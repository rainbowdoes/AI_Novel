import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dispatchLore} from './dispatch.ts';
import {getState,sortEntries,digest,profileFor} from './lore.ts';
import {demo,add,validate,setLine} from '../lib/story.ts';
import {blankPlan} from '../lib/workshop.ts';
const sql=new DatabaseSync(':memory:');
const db={
 prepare(q){
  const stm=sql.prepare(q);
  return {params:[],bind(...p){this.params=p;return this},async all(){return {results:stm.all(...this.params)}},async first(k){const v=stm.get(...this.params);return k?v?.[k]??null:v??null},run(){return {results:stm.all(...this.params)}}}
 },async batch(tasks){sql.exec('BEGIN');try{const result=tasks.map(t=>t.run());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}
};
import {bookBase,size} from '../lib/story.ts';
import {dispatchBatch} from './batch.ts';
import {persistBook} from './persist.ts';
const owner="preview",sample=demo();sample.rev=2;
const fixture=process.env.QA_FIXTURE?JSON.parse(readFileSync(process.env.QA_FIXTURE,"utf8")):null;
const initial=fixture?.book??bookBase("隔离验收","qa-book");
if(!fixture){
 add(initial,{title:"正式样本",body:"仅供隔离验收。",notes:[{kind:"事件",key:"QA01",value:"正式样本",quote:"隔离验收"}]});
 Object.assign(initial,{pending:false,rev:5,loreRev:3,locked:true,genre:"测试"});
}
const {id}=initial;
const entries=fixture?.entries??[{key:"C01",scope:"plan",name:"隔离计划",kind:"计划",aliases:[],fields:{test:"隔离"}}];
const list=(p={})=>dispatchBatch(db,owner,"qiye_batch_list",{id,...p});
const read=(scope)=>dispatchLore(db,owner,"qiye_lore_read",{id,scope,limit:60});
const book=async()=> (await getState(db,owner,id)).book;
let op=0;
async function params(p){const {rev,queueRev}=await list();return {rev,queueRev,requestId:"req"+(++op),...p}}
const run=async(name,p)=> dispatchBatch(db,owner,"qiye_batch_"+name,{id,...await params(p)});
async function gate(gate){
 const {rev,loreRev}=await list();
 return dispatchLore(db,owner,"qiye_lore_commit",{id,rev,loreRev,entries:[],requestId:"gate"+(++op),gate});
}
function draft(n,tag="初稿"){
 const body="仅限隔离测试。样本编号 "+n+"。\n版本标记为"+tag+"。";
 return {chapterNo:n,title:"验收样本 "+n,body,notes:[
 {kind:"事件",key:"QA"+n,value:tag,quote:tag},
 {kind:"伏笔",key:"QA_F",stage:n===2?"埋设":"推进",quote:"样本编号",value:"测试 "+n}],
 snapshot:{序号:n,标记:tag},snapshotQuote:tag,audit:{passed:true,summary:"隔离用例已通过，版本为"+tag,words:size(body)}}
}
function dump(){
 let out='';
 for(const t of ['books','pages','lore_heads','lore_entries','lore_ops','batch_heads','batch_queue','batch_ops']){
 const cols=sql.prepare('PRAGMA table_info('+t+')').all().map(c=>c.name);
 for(const r of sql.prepare('SELECT '+cols.map(c=>'quote('+c+') AS '+c).join(',')+' FROM '+t).all())
 out+='INSERT INTO '+t+' ('+cols.join(',')+') VALUES ('+cols.map(c=>r[c]).join(',')+');\n';
 }
 return out
}
const files=readdirSync("drizzle").filter(x=>x.endsWith(".sql")).sort();
const migrate=f=>sql.exec(readFileSync('drizzle/'+f,'utf8'));
let saved,ready,origFacts,plans;
test("在含两本书的 v2 库做增量升级，正文、计划、记忆与锁不变",async()=>{
 files.slice(0,2).forEach(migrate);
 for(const [i,b] of [sample,initial].entries()){
  validate(b);
  sql.prepare("INSERT INTO books(owner,id,rev,title,genre,total,updated) VALUES(?,?,?,?,?,?,?)").run(owner,b.id,b.rev,b.title,b.genre,b.ids.length,i+1);
  sql.prepare("INSERT INTO pages VALUES(?,?,?,?)").run(owner,b.id,0,JSON.stringify(b));
 }
 const hash=await digest({id,profile:profileFor(initial),entries:sortEntries(entries),locked:true});
 if(fixture)assert.equal(hash,fixture.digest);
 sql.prepare("INSERT INTO lore_heads VALUES(?,?,?,?,?)").run(owner,id,3,1,hash);
 for(const e of entries)sql.prepare("INSERT INTO lore_entries VALUES(?,?,?,?,?,?,?,?)").run(owner,id,e.key,e.scope,e.kind,e.name,JSON.stringify(e.aliases),JSON.stringify(e.fields));
 origFacts=await read("facts"); plans=await read("plan");
 files.slice(2).forEach(migrate);
 assert.deepEqual(await book(),initial);assert.deepEqual(await read("facts"),origFacts);
 assert.deepEqual((await getState(db,owner,"demo")).book,sample);
 assert.equal((await list()).queueRev,0);
 await assert.rejects(()=>run("draft",draft(2)),/锁定/);
 await assert.rejects(()=>dispatchBatch(db,"other","qiye_batch_list",{id}),/找不到/);
 await gate("unlock");saved=await book();
});
test("虚拟 2/3/4 均待审，正式仍为 1，事实未变，重复入队幂等，拒绝计划、错引句及旧版串写",async()=>{
 await assert.rejects(()=>run("draft",draft(3)),/补齐/);
 await assert.rejects(()=>run("draft",{...draft(2),notes:[{kind:"计划",key:"x",quote:"x",value:"x"}]}));
 await assert.rejects(()=>run("draft",{...draft(2),snapshotQuote:"未出现内容"}),/引句/);
 await assert.rejects(()=>run("draft",{...draft(2),audit:{passed:true,summary:"错误摘要",bodySha256:"0".repeat(64)}}),/正文已变更/);
 const p=await params(draft(2));await run("draft",p);
 assert.equal((await run("draft",p)).replayed,true);
 assert.equal((await run("draft",draft(2))).unchanged,true);
 assert.equal((await list()).queueRev,1);
 await assert.rejects(()=>run("draft",{...p,title:"不同内容"}),/请求编号/);
 await run("draft",draft(3));await run("draft",draft(4));
 const {items,official,queueRev}=await list();
 assert.equal(official,1);assert.equal(queueRev,3);
 assert.deepEqual(items.map(x=>[x.chapterNo,x.status,x.snapshot.序号]),[2,3,4].map(n=>[n,"pending",n]));
 assert.deepEqual(await book(),saved);assert.deepEqual((await read("facts")).items,origFacts.items);
 assert.deepEqual((await read("plan")).items,plans.items);
 assert.equal((await list({indexOnly:true,offset:1,limit:1})).items[0].body,undefined);
 const b=await book();add(b,draft(2));await assert.rejects(()=>persistBook(db,owner,b),/待审稿/);
 console.log('isolated official=1, pending=2,3,4, facts='+origFacts.total);
});
test("入队检查伏笔沿革、保留字段、字数及引句，旧客户端不能伪造程序审查",async()=>{
 const d=draft(5);const marker=await list();
 const missing={...d.notes[1],key:"从未埋设",stage:"兑现"};
 await assert.rejects(()=>run("draft",{...d,notes:[d.notes[0],missing]}),/尚未埋设/);
 await assert.rejects(()=>run("draft",{...d,notes:[d.notes[0],{...d.notes[1],stage:"埋设"}]}),/已经|已在/);
 await assert.rejects(()=>run("draft",{...d,notes:[{...d.notes[0],quote:"不存在的原文"}]}),/引句/);
 await assert.rejects(()=>run("draft",{...d,audit:{...d.audit,words:1}}),/字数/);
 await assert.rejects(()=>run("draft",{...d,audit:{...d.audit,__qiyeV4:{checked:true}}}),/保留字段/);
 assert.deepEqual(await list(),marker);
});
test("文字缩进、审计摘要、标题变化不影响下游，旧稿保留供单章比较",async()=>{
 const d=draft(2);
 await run("draft",{...d,body:"　"+d.body.replace("\n","\n\n　"),title:"改标题",audit:{...d.audit,summary:"改说明"}});
 const q=await list();
 assert(q.items.every(x=>x.review.status==="ready"&&x.review.checked));
 assert.equal(q.items[0].previous,undefined);
 const [r]=(await list({chapterNo:2,includePrevious:true})).items;
 assert.equal(r.previous.body,d.body);assert.equal(r.previous.revision,1);
 assert.equal(r.audit.__qiyeV4,undefined);
 assert.equal((await list({chapterNo:2,includePrevious:true,indexOnly:true})).items[0].previous,undefined);
});
test("原地返工保留后章，旧审计不能放行，重审按顺序，拦截并发覆盖",async()=>{
 const before=await list();
 const c=await Promise.allSettled([run("draft",draft(2,"返工")),run("draft",draft(2,"冲突"))]);
 assert.equal(c.filter(x=>x.status==="fulfilled").length,1);
 let after=await list();
 assert.equal(after.queueRev,before.queueRev+1);assert.equal(after.items[0].revision,before.items[0].revision+1);
 if(!after.items[0].body.includes("返工"))await run("draft",draft(2,"返工"));
 after=await list();
 for(const [i,row] of after.items.entries()){
  if(i===0)continue;
  assert.deepEqual({...row,review:before.items[i].review},before.items[i]);
  assert.equal(row.review.status,"stale");assert.equal(row.review.changedAt,2);
 }
 await assert.rejects(()=>run("approve",{from:2,to:3}),/复核/);
 await assert.rejects(()=>run("draft",draft(4)),/先复核第 3/);
 assert.equal((await run("draft",draft(3))).unchanged,false);
 assert.equal((await list({chapterNo:4,indexOnly:true})).items[0].review.status,"stale");
 await run("draft",draft(4));assert((await list()).items.every(x=>x.review.status==="ready"));
 await assert.rejects(()=>run("draft",{...draft(2),queueRev:before.queueRev}),/版本冲突/);
});
test("撤销中间章保留并拦住后稿，补齐后仅重新核对方可采用",async()=>{
 await run("discard",{chapterNo:3});
 const later=(await list({chapterNo:4})).items[0];
 assert.equal(later.review.changedAt,3);assert.match(later.review.issues.join(""),/补齐/);
 await assert.rejects(()=>run("draft",draft(4)),/补齐/);
 await run("draft",draft(3));
 await assert.rejects(()=>run("approve",{from:2,to:4}),/复核/);
 await run("draft",draft(4));
 assert((await list()).items.every(x=>x.review.status==="ready"));
});
test("快照单独变化也标记后稿，未更新引句或正文的已审稿不可暗改",async()=>{
 await run("draft",{...draft(3),snapshot:{序号:3,标记:"新状态"}});
 assert.equal((await list({chapterNo:4})).items[0].review.status,"stale");
 await run("draft",draft(4));
 const edit=sql.prepare("UPDATE batch_queue SET snapshot=? WHERE owner=? AND book=? AND chapterNo=3");
 edit.run('{"篡改":true}',owner,id);await assert.rejects(()=>run("approve",{from:2,to:3}),/校验记录/);
 edit.run(JSON.stringify({序号:3,标记:"新状态"}),owner,id);
});
test("旧版未改动稿可转正，锁定后继续沿用待审流程",async()=>{
 sql.prepare("UPDATE batch_queue SET audit=json_remove(audit,'$.__qiyeV4') WHERE owner=? AND book=? AND chapterNo=2").run(owner,id);
 await gate("lock");ready=await list();assert.equal(ready.locked,true);
 assert.equal(ready.items[0].review.checked,false);assert.equal(ready.items[0].review.status,"ready");
 if(!fixture&&process.env.QA_SEED)writeFileSync(process.env.QA_SEED,dump());
});
test("跳批、漏章拦截；对第 3 章注入写失败，整批连同收据和版本回滚",async()=>{
 const before=dump();
 await assert.rejects(()=>run("approve",{from:3,to:3}),/跳章/);
 await assert.rejects(()=>run("approve",{from:2,to:5}),/缺章/);
 sql.exec("CREATE TRIGGER qa_stop BEFORE UPDATE ON batch_queue WHEN NEW.chapterNo=3 AND NEW.status='approved' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
 await assert.rejects(()=>run("approve",{from:2,to:3}),/forced rollback/);
 sql.exec("DROP TRIGGER qa_stop");assert.ok(dump()===before);
});
test("一次批准 2–3，主线只增一版、伏笔与快照原子合并，4 独立，锁与计划保持",async()=>{
 const p=await params({from:2,to:3}),r=await run("approve",p);
 assert.equal((await run("approve",p)).replayed,true);
 const q=await list(),b=await book(),f=await read("facts");
 assert.equal(q.rev,ready.rev+1);assert.equal(q.loreRev,ready.loreRev);assert(q.locked);
 assert.equal(q.official,3);assert.equal(q.total,1);assert.deepEqual(q.items[0],ready.items[2]);
 assert.equal((await list({status:"approved"})).total,2);
 assert.deepEqual(b.chapters[b.ids[0]],initial.chapters[initial.ids[0]]);
 assert.equal(f.total,origFacts.total+6);assert.deepEqual(f.items.slice(0,origFacts.total),origFacts.items);
 for(const n of [2,3]){
 const row=ready.items[n-2];
 assert.equal(b.chapters[b.ids[n-1]].body,row.body);
 const snap=f.items.find(m=>m.key==="S0"+n);
 assert.deepEqual(snap.snapshot,row.snapshot);assert.deepEqual(JSON.parse(snap.value),row.snapshot)
 }
 assert.deepEqual(f.items.filter(m=>m.key==="QA_F").map(x=>x.stage),["埋设","推进"]);
 assert.deepEqual((await read("plan")).items,plans.items);
 console.log("isolated official="+r.official+", pending=4, facts="+f.total+", rev delta="+(q.rev-ready.rev)+", loreRev delta="+(q.loreRev-ready.loreRev));
});
test("单章/整批撤销、审计拦截",async()=>{
 const before=await book();
 await assert.rejects(()=>run("discard",{chapterNo:2}),/正式章节/);
 await run("discard",{chapterNo:4});assert.equal((await list({status:"discarded"})).total,1);
 assert.deepEqual(await book(),before);
 await gate("unlock");
 await run("draft",{...draft(4),audit:{passed:false,summary:"测试未过"}});
 await run("draft",draft(5));
 assert((await list()).items.every(x=>x.review.status==="blocked"));
 await assert.rejects(()=>run("approve",{from:4,to:4}),/审计未通过/);
 await run("discard",{all:true});assert.equal((await list()).total,0);
});
test("恢复版本后可重新批量入队，老主线及其正文留在归档，部分节拍拦截",async()=>{
 const b=await book(),previous=b.ids.slice(),prior=structuredClone(b.chapters);
 setLine(b,b.archives[0],0);assert.equal(b.ids.length,1);
 await persistBook(db,owner,b);
 for(const approved of [1,2,3]){
  const branch=await book();branch.workshop={chapters:[{...blankPlan(2),arc:"本章转折",scene:"现场",beats:["开门","进屋"],approved}]};
  await persistBook(db,owner,branch,true);
 }
 await assert.rejects(()=>run("draft",draft(2,"新线")),/部分节拍/);
 const all=await book();all.workshop.chapters[0].to=2;await persistBook(db,owner,all,true);
 await run("draft",draft(2,"新线"));await run("draft",draft(3,"新线"));
 assert.equal((await list({chapterNo:2,includePrevious:true})).items[0].previous,undefined);
 await run("approve",{from:2,to:3});
 const current=await book();assert.deepEqual(current.archives[1].ids,previous);
 assert.notEqual(previous[1],current.ids[1]);
 for(const cid of previous)assert.deepEqual(current.chapters[cid],prior[cid]);
 assert.equal(current.chapters[current.ids[1]].body,draft(2,"新线").body);
});
test("旧单章写入与旧书回归",async()=>{
 const b=await book();add(b,draft(4));await persistBook(db,owner,b);
 assert.equal((await list()).legacyPending,true);await assert.rejects(()=>run("draft",draft(5)),/单章待采用稿/);
 assert.deepEqual((await getState(db,owner,"demo")).book,sample);
});
