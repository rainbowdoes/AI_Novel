import {z} from "zod";
import {check,validate,uid,type Book} from "../lib/story";
import {validateWorkshop} from "../lib/workshop";
import {validateGoals} from "../lib/threads";
import {digest,getState,loreEntrySchema,loreProfileSchema,pagesFor,profileFor,sortEntries,type Lore} from "./lore";
import {validateDraft} from "./batch";

const version=z.number().int().nonnegative().safe();
const positive=version.min(1);
const id=z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const read=z.strictObject({id,rev:version,loreRev:version,queueRev:version.optional()});
const string=z.string();
const note=z.object({
 kind:string,key:string,value:string,quote:string.default(""),who:string.optional(),stage:string.optional(),
 snapshot:z.record(z.unknown()).optional()
});
const line={ids:z.array(string),pending:z.boolean()};
const bookShape=z.strictObject({
 id,rev:version,loreRev:positive.optional(),locked:z.boolean().optional(),...line,
 title:string,genre:string,idea:string,style:string,rules:string,voice:string,length:string,pos:string,read:version,
 chapters:z.record(z.object({title:string,body:string,notes:z.array(note)})),
 trials:z.array(z.object({...line,name:string,base:z.array(string),start:version})),archives:z.array(z.object(line)),
 orders:z.array(z.object({note:string,anchor:string,scope:string})),marks:z.array(string),extra:z.array(note),
 done:z.boolean(),styleRefs:z.array(string).max(100).optional(),workshop:z.unknown().optional(),
threadGoals:z.array(z.strictObject({origin:string,key:string,from:positive,to:positive,priority:z.boolean()})).optional(),
 summaries:z.record(z.string().max(1200)).optional()
});
const material={
 chapterNo:positive,revision:positive,title:string,body:string,notes:z.array(z.unknown()),snapshot:z.record(z.unknown()),
snapshotQuote:string,audit:z.record(z.unknown()),words:positive,updated:version,summary:z.string().max(1200).optional()
};
const historyShape=z.strictObject(material);
const rowShape=z.strictObject({...material,status:z.enum(["pending","approved","discarded"]),baseNo:version,
 baseId:string,chapterId:string.nullable()});
const internalShape=z.strictObject({checked:z.boolean().optional(),changedAt:positive.optional(),previous:positive.optional(),contentDigest:string.optional(),
 lint:z.array(string).optional(),warn:z.array(string).optional()});
const common={book:bookShape,entries:z.array(loreEntrySchema)};
const archiveShape=z.discriminatedUnion("format",[
 z.strictObject({format:z.literal("qiye-full/2"),...common,queueRev:version,queue:z.array(rowShape),history:z.array(historyShape)}),
 z.strictObject({format:z.literal("qiye-lore/1"),...common})
]);

type EntryRow=Omit<Lore,"aliases"|"fields">&{aliases:string;fields:string};
type Row=z.infer<typeof rowShape>;
type QueueRow=Omit<Row,"notes"|"snapshot"|"audit">&{notes:string;snapshot:string;audit:string};
const decode=({summary,...r}:QueueRow)=>({...r,...(summary?{summary}:{}),notes:JSON.parse(r.notes),snapshot:JSON.parse(r.snapshot),audit:JSON.parse(r.audit)});
const historyKey=(r:{chapterNo:number;revision:number})=>"history:"+r.chapterNo+":"+r.revision;

export async function exportArchive(db:D1Database,owner:string,input:unknown){
 check(owner,"请登录后导出");
 const q=read.parse(input);
 const {book}=await getState(db,owner,q.id);
 check(book,"找不到待备份的作品");
 check(book.rev===q.rev&&(book.loreRev??0)===q.loreRev,"版本冲突");
 // One consistent read of every auxiliary table, including the current book revision.
 // Only portable manuscript data is selected. Never copy real mutation receipts or owner IDs.
 const [head,lore,queue,history]=await db.batch([
  db.prepare("SELECT b.rev,coalesce(h.queueRev,0) AS queueRev FROM books b LEFT JOIN batch_heads h ON b.owner=h.owner AND b.id=h.book WHERE b.owner=? AND b.id=?").bind(owner,q.id),
  db.prepare("SELECT key,scope,kind,name,aliases,fields FROM lore_entries WHERE owner=? AND book=? ORDER BY key").bind(owner,q.id),
  db.prepare("SELECT chapterNo,revision,status,title,body,words,notes,snapshot,snapshotQuote,audit,updated,baseNo,baseId,chapterId,summary FROM batch_queue WHERE owner=? AND book=? ORDER BY chapterNo").bind(owner,q.id),
  db.prepare("SELECT receipt FROM batch_ops WHERE owner=? AND book=? AND requestId LIKE 'history:%' ORDER BY requestId").bind(owner,q.id)
 ]);
 const h=head.results[0] as {rev:number;queueRev:number}|undefined;
 check(h&&h.rev===book.rev&&(q.queueRev===undefined||q.queueRev===h.queueRev),"版本冲突");
 return {
  format:"qiye-full/2" as const,book,queueRev:h.queueRev,
  entries:(lore.results as EntryRow[]).map(r=>({...r,aliases:JSON.parse(r.aliases),fields:JSON.parse(r.fields)})),
  queue:(queue.results as QueueRow[]).map(decode),
  history:(history.results as {receipt:string}[]).map(r=>JSON.parse(r.receipt))
 };
}

function checkEntries(entries:Lore[]){
 const names=new Set<string>();
 check(new Set(entries.map(x=>x.key)).size===entries.length,"设定编号重复");
 for(const item of entries)for(const word of [item.name,...item.aliases]){
  const fullName=[item.scope,item.kind,word].join(":");
  check(!names.has(fullName),"同类设定的名称或别名重复");
  names.add(fullName);
 }
}

export async function restoreArchive(db:D1Database,owner:string,input:unknown){
 check(owner,"请登录后导入");
 const data=archiveShape.parse(input);
 const {workshop,...base}=data.book;
 const b:Book={...base,id:uid(),rev:1};
 if(workshop!==undefined)b.workshop=validateWorkshop(workshop);
 const entries=sortEntries(data.entries);
 const hasLore=!!base.loreRev;
 check(hasLore===!!entries.length&&(hasLore||(!base.locked&&data.format!=="qiye-lore/1")),"设定档案不完整");
 if(hasLore){
  loreProfileSchema.parse(profileFor(b));checkEntries(entries);
  b.loreRev=1;b.locked=true; // Unlocking is per copy and requires fresh authorization.
 }
 validate(b);validateGoals(b);
if(b.styleRefs)check(b.styleRefs.every(ref=>Object.hasOwn(b.chapters,ref)),"认可样文缺少对应章节");
 if(b.summaries)check(Object.keys(b.summaries).every(ref=>Object.hasOwn(b.chapters,ref)),"章节摘要缺少对应章节");
 const {queue,queueRev,history}=data.format==="qiye-full/2"?data:{queue:[],queueRev:0,history:[]};
 const now=Date.now();
 // Inserts only, all in one transaction. The source book and its receipts are never touched.
 const commands=[
  db.prepare("INSERT INTO books(owner,id,rev,title,genre,total,updated) VALUES(?,?,?,?,?,?,?)")
   .bind(owner,b.id,b.rev,b.title,b.genre,b.ids.length,now),
  ...pagesFor(db,owner,b)
 ];
 if(hasLore){
  const hash=await digest({id:b.id,profile:profileFor(b),entries,locked:true});
  commands.push(db.prepare("INSERT INTO lore_heads(owner,book,loreRev,locked,digest) VALUES(?,?,1,1,?)").bind(owner,b.id,hash));
  for(const e of entries)commands.push(db.prepare("INSERT INTO lore_entries(owner,book,key,scope,kind,name,aliases,fields) VALUES(?,?,?,?,?,?,?,?)")
   .bind(owner,b.id,e.key,e.scope,e.kind,e.name,JSON.stringify(e.aliases),JSON.stringify(e.fields)));
 }
 if(queueRev>0)commands.push(db.prepare("INSERT INTO batch_heads(owner,book,queueRev) VALUES(?,?,?)").bind(owner,b.id,queueRev));
 const revisions=new Map(queue.map(row=>[row.chapterNo,row.revision]));
 check(revisions.size===queue.length,"待审队列章号重复");
 const savedHistory=new Set<string>();
 for(const h of history){
  const key=historyKey(h);
  check(h.revision<(revisions.get(h.chapterNo)??0)&&!savedHistory.has(key),"历史稿件版本无效");
  savedHistory.add(key);
  check(!Object.hasOwn(h.audit,"__qiyeV4")&&(await validateDraft(h)).words===h.words,"历史稿件校验失败");
  commands.push(db.prepare("INSERT INTO batch_ops(owner,book,requestId,fingerprint,receipt) VALUES(?,?,?,?,?)")
   .bind(owner,b.id,key,await digest(h),JSON.stringify(h)));
 }
 for(const r of queue){
  check(r.revision<=queueRev&&r.baseNo<r.chapterNo,"队列版本或起点无效");
  check(r.baseNo?Object.hasOwn(b.chapters,r.baseId):!r.baseId,"缺少稿件所据章节");
  if(r.status==="pending"){
   check(!b.pending&&!b.done&&r.chapterNo>b.ids.length&&r.baseNo<=b.ids.length&&(b.ids[r.baseNo-1]??"")===r.baseId,"待审稿与主线不一致");
  }
  if(r.status==="approved"){
   check(r.chapterId&&Object.hasOwn(b.chapters,r.chapterId)&&b.chapters[r.chapterId].body===r.body,"已采用稿与存档不一致");
  }else check(r.chapterId===null,"尚未采用的稿件不能指向正式章节");
  const {__qiyeV4:metadata,...audit}=r.audit;
  const internal=internalShape.parse(metadata??{});
  if(internal.previous)check(savedHistory.has(historyKey({...r,revision:internal.previous})),"待审稿缺少上一次修订");
  if(internal.changedAt)check(internal.changedAt<r.chapterNo,"复核章号无效");
  const verified=await validateDraft({...r,audit});
  check(verified.words===r.words,"稿件字数不符");
  if(internal.contentDigest)check(internal.contentDigest===verified.contentDigest,"稿件的审稿依据已变化");
  const restoredAudit={...audit,__qiyeV4:{...internal,contentDigest:verified.contentDigest}};
  commands.push(db.prepare(`INSERT INTO batch_queue(owner,book,chapterNo,status,revision,baseNo,baseId,title,body,notes,snapshot,snapshotQuote,hooks,audit,words,updated,chapterId,summary)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(owner,b.id,r.chapterNo,r.status,r.revision,r.baseNo,r.baseId,r.title,r.body,
    JSON.stringify(r.notes),JSON.stringify(r.snapshot),r.snapshotQuote,JSON.stringify(verified.hooks),JSON.stringify(restoredAudit),r.words,r.updated,r.chapterId,r.summary??""));
 }
 await db.batch(commands);
 return {id:b.id,rev:b.rev,locked:!!b.locked,queueRev};
}
