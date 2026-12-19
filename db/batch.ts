import {z} from "zod";
import {isPartialPlan} from "../lib/workshop";
import {pendingThrough,reviewPrefix,splitAudit,type Checks} from "./batch-review";
import type {DraftReview,PreviousDraft} from "../lib/batch-contract";
import {check,validate,validateNotes,size,uid,line,stages,type Chapter,type Book} from "../lib/story";
import {lintDraft,bannedWords} from "../lib/lint";
import {workshopChapter} from "../lib/workshop";
import {canon,digest,getState,pagesFor,readEntries} from "./lore";

const token=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const num=z.number().int().min(1).max(1000000),rev=z.number().int().nonnegative().safe();
const text=z.string().min(1).max(8000).refine(x=>!!x.trim());
const object=z.record(z.unknown()).refine(o=>Object.keys(o).length>0&&JSON.stringify(o).length<=24000);
const note=z.strictObject({kind:z.enum(["事件","人物","关系","状态","认知","伏笔"]),key:text,value:text,quote:text,who:text.optional(),stage:z.enum(stages as [string,...string[]]).optional()});
const base={id:token,rev,queueRev:rev,requestId:token};
const optionalRange={from:num.optional(),to:num.optional(),chapterNo:num.optional()};
const listSchema=z.strictObject({id:token,...optionalRange,status:z.enum(["all","pending","approved","discarded"]).default("pending"),indexOnly:z.boolean().default(false),includePrevious:z.boolean().default(false),limit:z.number().int().min(1).max(20).default(3),offset:rev.default(0)});
const draftSchema=z.strictObject({...base,chapterNo:num,title:z.string().trim().min(1).max(160),body:z.string().min(1).max(40000),
 notes:z.array(note).max(120),snapshot:object,snapshotQuote:text,summary:z.string().max(1200).optional(),
 audit:z.object({passed:z.boolean(),summary:text,words:num.optional(),bodySha256:z.string().regex(/^[0-9a-f]{64}$/).optional()}).passthrough().refine(o=>JSON.stringify(o).length<=16000)
});
const approveSchema=z.strictObject({...base,from:num,to:num});
const discardSchema=z.strictObject({...base,...optionalRange,all:z.boolean().optional()});
const submission=draftSchema.pick({chapterNo:true,title:true,body:true,notes:true,snapshot:true,snapshotQuote:true,audit:true,summary:true}).strip();
type Draft=z.infer<typeof submission>;
type Index={chapterNo:number;revision:number;status:string;title:string;words:number;updated:number;chapterId:string|null;baseId:string;baseNo:number;audit:string};
type Row=Index & {snapshotQuote:string;body:string;notes:string;snapshot:string;hooks:string;summary?:string};
const columns="chapterNo,revision,status,title,words,updated,chapterId,baseId,baseNo,audit";
const readRow=(x:Row)=>({...x,audit:splitAudit(x.audit).audit,snapshot:JSON.parse(x.snapshot),notes:JSON.parse(x.notes),hooks:JSON.parse(x.hooks)});
type Range={chapterNo?:number;from?:number;to?:number;all?:boolean};
function bounds(p:Range,discard=false){
 const n=Number(p.chapterNo!=null)+Number(p.from!=null||p.to!=null)+Number(!!p.all);
 check(discard?n===1:n<=1,"请指定单章、区间或全部待审章中的一项");
 if(discard&&!p.all&&p.chapterNo==null)check(p.from&&p.to,"请给出完整的待撤销区间");
 const lo=p.chapterNo??p.from??1,hi=p.chapterNo??p.to??1000000;
 check(lo<=hi,"章号范围无效");
 return [lo,hi];
}
async function selectArgs(p:Draft){
 const {title,body,notes,snapshot,audit,snapshotQuote}=p,summary=p.summary?.trim()??"";
 check(!Object.hasOwn(audit,"__qiyeV4"),"请移除审计中的系统保留字段");
 validateNotes({title,body,notes});
 check(body.includes(snapshotQuote),"快照引句不在正文中");
 check(!notes.some(m=>m.key===snapshotKey(p.chapterNo)&&m.kind==="状态"),"章节快照由系统登记，请移除重复状态");
 check(notes.some(m=>m.kind==="事件"),"请至少提供一条有引句的本章事件");
 check(JSON.stringify(notes).length<=64000,"本章记忆过长");
 const hooks=notes.filter(n=>n.kind==="伏笔");
 const words=size(body);
 if(audit.bodySha256){
  const normalized=body.replace(/\r\n?/g,"\n").replace(/^\n+|\n+$/g,"");
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(normalized));
  const hex=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  check(audit.bodySha256===hex,"审计所据正文已变更，请重新运行审计");
 }
 check(audit.words===undefined||audit.words===words,"审计字数与正文字数不符");
 // A recap is optional; older drafts without one keep their original digest.
 const data={body,title,notes,snapshot,snapshotQuote,hooks,audit,words,...(summary?{summary}:{})};
 return {...data,contentDigest:await digest(data)};
}
export async function validateDraft(input:unknown){
 return selectArgs(submission.parse(input));
}
const historyKey=(chapterNo:number,revision:number)=>"history:"+chapterNo+":"+revision;
function storyContent(v:Pick<Draft,"body"|"notes"|"snapshot">){
 // A new title, a different evidence excerpt or paragraph indentation alone
 // does not change the scene that later drafts depend on.
 const body=v.body.split(/\r?\n/).map(p=>p.trim()).filter(Boolean).join("").replace(/[ \t　]+/g," ");
 return canon({body,notes:v.notes.map(m=>[m.kind,m.key,m.value,m.who??"",m.stage??""]),snapshot:v.snapshot});
}
function invalidateLater(db:D1Database,owner:string,id:string,changedAt:number){
 // Touch metadata only. The same transactional queue guard protects this
 // update and the preceding submission, including drafts from older clients.
 return db.prepare(`UPDATE batch_queue SET audit=json_set(audit,'$.__qiyeV4.changedAt',?)
  WHERE owner=? AND book=? AND status='pending' AND chapterNo>?`).bind(changedAt,owner,id,changedAt);
}
const snapshotKey=(n:number)=>"S"+String(n).padStart(2,"0");
async function header(db:D1Database,owner:string,id:string){
 const state=await getState(db,owner,id);
 const b=state.book;check(b,"找不到该作品");
 const q=await db.prepare("SELECT queueRev FROM batch_heads WHERE owner=? AND book=?").bind(owner,id).first<number>("queueRev")??0;
 return {b,q};
}
async function verifyRead(db:D1Database,owner:string,b:Book,q:number){
 const v=await db.prepare("SELECT b.rev,coalesce(h.queueRev,0) AS q FROM books b LEFT JOIN batch_heads h ON b.owner=h.owner AND b.id=h.book WHERE b.owner=? AND b.id=?").bind(owner,b.id).first<{rev:number;q:number}>();
 check(v&&v.rev===b.rev&&v.q===q,"书籍或队列版本变化，请刷新");
}
export async function batchList(db:D1Database,owner:string,input:unknown){
 check(owner,"请登录后查看待审区");
 const p=listSchema.parse(input),{b,q}=await header(db,owner,p.id);
 const [lo,hi]=bounds(p);
 const where=" WHERE owner=? AND book=? AND chapterNo BETWEEN ? AND ?"+(p.status==="all"?"":" AND status=?");
 const args=[owner,p.id,lo,hi,...(p.status==="all"?[]:[p.status])];
 const [count,rows]=await db.batch([
  db.prepare("SELECT count(*) n FROM batch_queue"+where).bind(...args),
  db.prepare("SELECT "+columns+(p.indexOnly?"":",body,notes,hooks,snapshot,snapshotQuote,summary")+" FROM batch_queue"+where+" ORDER BY chapterNo LIMIT ? OFFSET ?").bind(...args,p.limit,p.offset)
 ]);
 const end=rows.results.reduce<number>((max,raw)=>{const r=raw as Row;return r.status==="pending"?Math.max(max,r.chapterNo):max},0);
 const reviews=end?reviewPrefix(b,await pendingThrough(db,owner,b,end)).reviews:new Map<number,DraftReview>();
 const items=rows.results.map(raw=>{
  const r=raw as Row,{audit,checks}=splitAudit(r.audit);
  const review:DraftReview=reviews.get(r.chapterNo)??{status:r.status==="approved"?"ready":"blocked",issues:[],checked:!!checks.checked};
  return {...(p.indexOnly?{...r,audit}:readRow(r)),review,previous:undefined as PreviousDraft|undefined};
 });
 if(p.includePrevious&&!p.indexOnly&&p.chapterNo&&items.length){
  const {checks}=splitAudit((rows.results[0] as Row).audit);
  if(checks.previous){
   const raw=await db.prepare("SELECT receipt FROM batch_ops WHERE owner=? AND book=? AND requestId=?")
    .bind(owner,p.id,historyKey(p.chapterNo,checks.previous)).first<string>("receipt");
   if(raw){
    const {revision,title,body,words,snapshot,notes,snapshotQuote}=JSON.parse(raw);
    items[0].previous={revision,title,body,words,snapshot,notes,snapshotQuote};
   }
  }
 }
 await verifyRead(db,owner,b,q);
 return {id:b.id,rev:b.rev,loreRev:b.loreRev??0,locked:!!b.locked,official:b.ids.length-Number(b.pending),legacyPending:b.pending,queueRev:q,total:Number((count.results[0] as {n:number}).n),offset:p.offset,items}
}

async function promote(b:Book,row:Row){
 check(row.status==="pending"&&row.chapterNo===b.ids.length+1,"只能连续采用下一章");
 check(row.baseNo<=b.ids.length&&(b.ids[row.baseNo-1]??"")===row.baseId,"此稿所据主线已变化，请重新审稿");
 const {chapterNo,title,body,notes,snapshot,snapshotQuote,audit}=readRow(row),summary=row.summary||undefined;
 const {checks}=splitAudit(row.audit);
 check(!checks.changedAt,"第 "+chapterNo+" 章所据前文已变化，请先复核并重新提交");
 const data=await validateDraft({chapterNo,title,body,notes,snapshot,snapshotQuote,audit,summary});
 check(!checks.contentDigest||checks.contentDigest===data.contentDigest,"待审稿与提交时的校验记录不一致");
 check(data.audit.passed,"审计未通过，不能转正第"+chapterNo+"章");
 check(canon(data.hooks)===canon(JSON.parse(row.hooks))&&row.words===data.words,"待审稿已损坏");
 const snapshotNote={kind:"状态",key:snapshotKey(chapterNo),value:JSON.stringify(data.snapshot),quote:data.snapshotQuote,snapshot:data.snapshot};
 const ch:Chapter={title,body,notes:[...data.notes,snapshotNote]};
 const id=uid();
 b.chapters[id]=ch;b.ids.push(id);
 if(data.summary)b.summaries={...b.summaries,[id]:data.summary};
 return id;
}

export async function batchWrite(db:D1Database,owner:string,operation:string,input:unknown){
 check(owner,"请登录后操作");
 check(["qiye_batch_draft","qiye_batch_approve","qiye_batch_discard"].includes(operation),"未知队列操作");
 const p=operation==="qiye_batch_draft"?draftSchema.parse(input):
  operation==="qiye_batch_approve"?approveSchema.parse(input):discardSchema.parse(input);
 const {id,rev:bookRev,queueRev,requestId}=p;
 const fp=await digest({operation,p});
 const replay=async()=>{
  const r=await db.prepare("SELECT fingerprint,receipt FROM batch_ops WHERE owner=? AND book=? AND requestId=?")
    .bind(owner,id,requestId).first<{fingerprint:string;receipt:string}>();
  if(!r)return null;
  check(r.fingerprint===fp,"同一请求编号不能用于不同操作");
  return {...JSON.parse(r.receipt),replayed:true};
 };
 const prev=await replay();if(prev)return prev;
 const {b,q}=await header(db,owner,id);
 if(bookRev!==b.rev||q!==queueRev){
  const retried=await replay();if(retried)return retried;
  throw new Error("书籍或队列版本冲突，请重新查询");
 }
 const now=Date.now(),commands:D1PreparedStatement[]=[];
 let result:Record<string,unknown>,delta=1;
 if("body" in p){
  check(!b.locked,"正文执笔已锁定");
  check(!b.pending&&!b.done,"请先处理单章待采用稿或恢复连载");
  const n=p.chapterNo;
  check(n>b.ids.length,"不能覆盖正式章节");
  check(!isPartialPlan(b.workshop,n),"本章只选了部分节拍，请完成全章节拍后再提交待审稿");
  const data=await selectArgs(p);
  const old=await db.prepare("SELECT * FROM batch_queue WHERE owner=? AND book=? AND chapterNo=?").bind(owner,id,n).first<Row>();
  // A rollback archives the old line. Reusing a number on the new line must
  // not erase a chapter still on the current one or lose the archived text.
  if(old?.status==="approved"){
   const cid=old.chapterId;
   check(cid&&!b.ids.includes(cid)&&Object.hasOwn(b.chapters,cid)&&b.archives.some(a=>a.ids.includes(cid)),
    "已批准的稿件未归档，不能覆盖");
  }
  const prefix=reviewPrefix(b,await pendingThrough(db,owner,b,n-1));
  check(!prefix.missing&&prefix.next===n,"请先补齐前面的待审章节");
  check(!prefix.stale,"请先复核第 "+prefix.stale+" 章并重新提交");
  check(!prefix.invalid,"请先修正第 "+prefix.invalid+" 章的伏笔");
  const errors=prefix.track(n,data.hooks);
  check(!errors.length,"第 "+n+" 章"+errors[0]);
  // Deterministic checks: the submitter's self-assessment is not the only gate.
  const earlier=await db.prepare("SELECT body FROM batch_queue WHERE owner=? AND book=? AND status='pending' AND chapterNo<? AND chapterNo>=? ORDER BY chapterNo").bind(owner,id,n,n-3).all<{body:string}>();
  const official=b.ids.slice(-3).map(k=>b.chapters[k].body);
  const constraints=b.loreRev?(await readEntries(db,owner,id,"canon")).filter(x=>x.kind==="创作约束").flatMap(x=>Object.values(x.fields)):[];
  const lint=lintDraft({body:data.body,length:b.length,previous:[...official,...earlier.results.map(r=>r.body)].slice(-3),
    banned:bannedWords(workshopChapter(b.workshop,n)?.limits??"",b.rules,...constraints)});
  const baseNo=b.ids.length,baseId=b.ids.at(-1)??"";
  const previous=old&&old.status!=="approved"?readRow(old):undefined;
  const checks:Checks=previous?splitAudit(old!.audit).checks:{};
  const same=old?.status==="pending"&&old.baseNo===baseNo&&old.baseId===baseId&&
    !checks.changedAt&&checks.contentDigest===data.contentDigest&&canon(checks.lint??[])===canon(lint.blocking);
  if(same)delta=0;
  const revision=(old?.revision??0)+delta;
  const meta:Checks={checked:true,contentDigest:data.contentDigest,previous:checks.previous,lint:lint.blocking,warn:lint.warnings};
  if(!same&&previous){
   const {chapterNo,revision,title,body,notes,snapshot,snapshotQuote,audit,words,updated}=previous;
   if(body!==data.body||title!==data.title||canon(notes)!==canon(data.notes)||canon(snapshot)!==canon(data.snapshot)||snapshotQuote!==data.snapshotQuote){
    // Public request IDs cannot contain ':'. Store each displaced draft once
    // in the same transaction, without nesting earlier versions.
    const prior={chapterNo,revision,title,body,notes,snapshot,snapshotQuote,audit,words,updated};
    commands.push(db.prepare("INSERT INTO batch_ops(owner,book,requestId,fingerprint,receipt) VALUES(?,?,?,?,?)")
     .bind(owner,id,historyKey(n,revision),await digest(prior),JSON.stringify(prior)));
    meta.previous=revision;
   }
   if(old?.status==="pending"&&storyContent(previous)!==storyContent(data))
    commands.push(invalidateLater(db,owner,id,n));
  }
  if(!same)commands.push(db.prepare(`INSERT INTO batch_queue(owner,book,chapterNo,status,revision,baseNo,baseId,title,body,notes,snapshot,snapshotQuote,hooks,audit,words,updated,summary)
    VALUES(?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(owner,book,chapterNo) DO UPDATE SET status='pending',revision=excluded.revision,
    baseNo=excluded.baseNo,baseId=excluded.baseId,title=excluded.title,body=excluded.body,notes=excluded.notes,
    snapshot=excluded.snapshot,snapshotQuote=excluded.snapshotQuote,hooks=excluded.hooks,
    audit=excluded.audit,words=excluded.words,updated=excluded.updated,chapterId=NULL,summary=excluded.summary`)
    .bind(owner,id,n,revision,baseNo,baseId,data.title,data.body,JSON.stringify(data.notes),JSON.stringify(data.snapshot),
      data.snapshotQuote,JSON.stringify(data.hooks),JSON.stringify({...data.audit,__qiyeV4:meta}),data.words,now,data.summary??""));
  const issues:string[]=[];
  if(prefix.failed)issues.push("请先处理第 "+prefix.failed+" 章的审查问题。");
  if(!data.audit.passed)issues.push("提交者自评未通过，请修订后重新提交。");
  issues.push(...lint.blocking.map(x=>"程序检查："+x));
  result={status:"pending",chapterNo:n,revision,words:data.words,unchanged:!!same,
   review:{status:issues.length?"blocked":"ready",issues,checked:true,warnings:lint.warnings}};
 }else if(operation==="qiye_batch_discard"){
  const [lo,hi]=bounds(p,true);
  const rows=await db.prepare("SELECT chapterNo FROM batch_queue WHERE owner=? AND book=? AND status='pending' AND chapterNo BETWEEN ? AND ? ORDER BY chapterNo").bind(owner,id,lo,hi).all<{chapterNo:number}>();
  check(rows.results.length>0&&(("all" in p&&p.all)||rows.results.length===hi-lo+1),"只能丢弃存在的待审章，不能撤销正式章节");
  commands.push(db.prepare("UPDATE batch_queue SET status='discarded',updated=? WHERE owner=? AND book=? AND status='pending' AND chapterNo BETWEEN ? AND ?").bind(now,owner,id,lo,hi));
  commands.push(invalidateLater(db,owner,id,lo));
  result={status:"discarded",chapters:rows.results.map(x=>x.chapterNo)};
 }else{
  check(!b.pending&&!b.done,"请先处理单章待采用稿或恢复连载");
  const {from,to}=p;
  check(from&&to&&from===b.ids.length+1&&to>=from,"禁止跳章，必须从第"+(b.ids.length+1)+"章开始连续转正");
  const rows=await db.prepare("SELECT * FROM batch_queue WHERE owner=? AND book=? AND status='pending' AND chapterNo BETWEEN ? AND ? ORDER BY chapterNo").bind(owner,id,from,to).all<Row>();
  check(rows.results.length===to-from+1,"待审区间缺章，拒绝部分转正");
  const {reviews}=reviewPrefix(b,await pendingThrough(db,owner,b,to));
  for(const row of rows.results){
   const review=reviews.get(row.chapterNo);
   check(review?.status==="ready","第 "+row.chapterNo+" 章审计未通过，"+(review?.issues[0]||"请刷新队列"));
  }
  b.archives.unshift(line(b));
  const ids:string[]=[];
  for(const row of rows.results)ids.push(await promote(b,row));
  b.rev++;b.pos=ids[0];b.read=Math.max(b.read,from);validate(b);
  commands.push(db.prepare("UPDATE books SET rev=?,total=?,updated=? WHERE owner=? AND id=?").bind(b.rev,b.ids.length,now,owner,id),
   db.prepare("DELETE FROM pages WHERE owner=? AND book=?").bind(owner,id),...pagesFor(db,owner,b),
   ...ids.map((cid,i)=>db.prepare("UPDATE batch_queue SET status='approved',chapterId=?,updated=? WHERE owner=? AND book=? AND chapterNo=? AND status='pending'").bind(cid,now,owner,id,from+i)));
  result={status:"approved",from,to,ids,official:b.ids.length};
 }
 const receipt={...result,requestId,id,rev:b.rev,loreRev:b.loreRev??0,locked:!!b.locked,queueRev:q+delta};
 // Conditional NOT NULL aborts the whole D1 transaction on either revision race.
 const guard=db.prepare(`INSERT INTO batch_heads(owner,book,queueRev) VALUES(?,?,CASE WHEN
    (SELECT rev FROM books WHERE owner=? AND id=?)=? AND
    COALESCE((SELECT queueRev FROM batch_heads WHERE owner=? AND book=?),0)=? THEN ? ELSE NULL END)
    ON CONFLICT(owner,book) DO UPDATE SET queueRev=excluded.queueRev`).bind(owner,id,owner,id,bookRev,owner,id,q,q+delta);
 const log=db.prepare("INSERT INTO batch_ops(owner,book,requestId,fingerprint,receipt) VALUES(?,?,?,?,?)")
   .bind(owner,id,requestId,fp,JSON.stringify(receipt));
 try{await db.batch([guard,log,...commands])}
 catch(e){
  const retried=await replay();if(retried)return retried;
  if(/NOT NULL|UNIQUE/.test(String(e)))throw new Error("书籍或队列版本冲突，请刷新后重试");
  throw e
 }
 return {...receipt,replayed:false};
}

export async function dispatchBatch(db:D1Database,owner:string,name:string,args:Record<string,unknown>){
 if(name==="qiye_batch_list")return batchList(db,owner,args);
 if(name.startsWith("qiye_batch_"))return batchWrite(db,owner,name,args);
 return null;
}
