import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {exportArchive,restoreArchive} from './backup.ts';
import {batchWrite,batchList} from './batch.ts';
import {isFullBackup} from '../lib/backup.ts';
import {getState,loreRead,writeLore,profileFor} from './lore.ts';
import {blankPlan} from '../lib/workshop.ts';
import {demo,add} from '../lib/story.ts';
import {persistBook} from './persist.ts';

function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const filename of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())
  sql.exec(readFileSync('drizzle/'+filename,'utf8'));
 const db={
  prepare(q){
   const stm=sql.prepare(q);
   return {params:[],bind(...p){this.params=p;return this},async all(){return this.run()},
    async first(k){const v=stm.get(...this.params);return k?v?.[k]??null:v??null},
    run(){return {results:stm.all(...this.params)}}}
  },
  async batch(tasks){
   sql.exec('BEGIN');
   try{const result=tasks.map(t=>t.run());sql.exec('COMMIT');return result}
   catch(err){sql.exec('ROLLBACK');throw err}
  }
 };
 return {sql,db};
}
const owner="test-writer",id="test-book";
const entries=[
 {key:'P1',scope:'canon',kind:'角色',name:'主角',aliases:['他'],fields:{身份:'旅人'}},
 {key:'A1',scope:'plan',kind:'计划',name:'后篇',aliases:[],fields:{走向:'去看海'}}
];
const read=async(db,key=id)=>{
 const {book:b}=await getState(db,owner,key);
 return exportArchive(db,owner,{id:key,rev:b.rev,loreRev:b.loreRev??0})
};
async function source(db,lore=true){
 if(lore){
  await writeLore(db,owner,"init",{id,requestId:"seed",rev:0,loreRev:0,profile:profileFor(demo()),entries});
  await writeLore(db,owner,"commit",{id,requestId:"open",rev:1,loreRev:1,gate:"unlock",entries:[]});
 }else{
  await persistBook(db,owner,{...demo(),id});
 }
 const {book}=await getState(db,owner,id);
 book.workshop={chapters:[{...blankPlan(5),arc:'新方向',approved:1}]};
 if(!lore){book.styleRefs=[book.ids[0]];book.threadGoals=[{origin:book.ids[0],key:'退信',from:2,to:3,priority:true}]}
 book.rev=(await persistBook(db,owner,book,true)).rev;
 add(book,{title:"天光",body:"天色微亮。",notes:[]},0,true);
 await persistBook(db,owner,book);
 const first=book.ids.length+1;
 const run=async(action,p)=>{
  const {rev,queueRev}=await batchList(db,owner,{id});
  return batchWrite(db,owner,'qiye_batch_'+action,{id,rev,queueRev,requestId:'operation'+queueRev,...p})
 };
 const submit=(n,title)=>run('draft',{chapterNo:n,title,body:title+'。',notes:[{kind:'事件',key:'T'+n,value:title,quote:title}],
  snapshot:{地点:title},snapshotQuote:title,audit:{passed:true,summary:'已核对'}});
 await submit(first,'车站');await run('approve',{from:first,to:first});
 await submit(first+1,'沙滩');await submit(first+2,'小巷');await submit(first+1,'庭院');
 return read(db);
}

for(const lore of [true,false])test('独立恢复'+(lore?'设定书':'普通书')+'，保留主线、试稿、工作区、待审修订及失效标记',async()=>{
 const {db,sql}=fixture(),file=await source(db,lore);
 assert.ok(isFullBackup(JSON.stringify(file)));
 assert.equal(file.history.length,1);
 assert.equal(file.history[0].title,'沙滩');
 assert.ok(!JSON.stringify(file).includes(owner));
 const copy=await restoreArchive(db,owner,file);
 assert.notEqual(copy.id,id);assert.equal(copy.locked,lore);
 assert.deepEqual(await read(db),file);
 const result=await read(db,copy.id);
 for(const k of ['ids','chapters','archives','workshop','trials','styleRefs','threadGoals'])assert.deepEqual(result.book[k],file.book[k]);
 assert.deepEqual(result.entries,file.entries);
 assert.deepEqual(result.history,file.history);
 assert.deepEqual(result.queue,file.queue);
 assert.equal(sql.prepare('SELECT count(*) n FROM batch_ops WHERE book=?').get(copy.id).n,1);
 const review=await batchList(db,owner,{id:copy.id});
 assert.equal(review.items[1].review.status,'stale');
 assert.equal((await batchList(db,owner,{id:copy.id,chapterNo:review.items[0].chapterNo,includePrevious:true})).items[0].previous.title,'沙滩');
 const approval={id:copy.id,requestId:"adopt",rev:copy.rev,queueRev:copy.queueRev,from:review.official+1,to:review.official+2};
 await assert.rejects(()=>batchWrite(db,owner,"qiye_batch_approve",approval),/复核|调整|审核|审计/);
 await batchWrite(db,owner,"qiye_batch_approve",{...approval,to:approval.from});
 assert.equal((await batchList(db,owner,{id:copy.id})).official,review.official+1);
 if(lore)assert.equal((await loreRead(db,owner,{id:copy.id,scope:'plan'})).items[0].name,'后篇');
});
test('兼容旧版 qiye-lore/1，恢复始终锁定，独立审批表为空',async()=>{
 const {db}=fixture();
 const {book,entries}=await source(db);
 const data={format:"qiye-lore/1",book,entries};
 assert.ok(isFullBackup(JSON.stringify(data)));assert.equal(isFullBackup("第一章"),false);
 assert.equal(isFullBackup('{"format":"qiye/1"}'),false);
 const copy=await restoreArchive(db,owner,data);
 const result=await read(db,copy.id);
 assert.equal(result.book.locked,true);assert.equal(result.queue.length,0);
 assert.deepEqual(result.entries,entries);assert.deepEqual(result.book.chapters,book.chapters);
});
test('拒绝跨用户、旧版本、格式错位、伪造历史与错误引句，故障整批回滚',async()=>{
 const {db,sql}=fixture(),file=await source(db);
 const q={id,rev:file.book.rev,loreRev:file.book.loreRev};
 await assert.rejects(()=>exportArchive(db,'other',q),/找不到/);
 for(const key of ['rev','loreRev','queueRev'])await assert.rejects(()=>exportArchive(db,owner,{...q,[key]:0}),/版本/);
 await assert.rejects(()=>restoreArchive(db,'',file));
 for(const corrupt of [
  f=>f.owner='other',f=>f.book.owner='other',f=>f.entries[0].scope='facts',
  f=>f.entries.push(f.entries[0]),f=>f.book.threadGoals=[{origin:'lost',key:'退信',from:2,to:3,priority:true}],f=>f.book.workshop.chapters[0].approved=99,
  f=>f.history[0].revision=40,f=>f.history[0].requestId='auth',
  f=>f.queue[1].notes[0].quote='不存在',f=>f.queue[1].body+='被改动',f=>f.queue[1].status='approved',
  f=>f.queue[1].audit.__qiyeV4.contentDigest='修改过的摘要'
 ]){
  const copy=structuredClone(file);corrupt(copy);
  await assert.rejects(()=>restoreArchive(db,owner,copy));
 }
 sql.exec("CREATE TRIGGER stop_import BEFORE INSERT ON batch_queue BEGIN SELECT RAISE(ABORT, 'rollback'); END");
 await assert.rejects(()=>restoreArchive(db,owner,file),/rollback/);
 assert.deepEqual(await read(db),file);
 for(const tbl of ['books','pages','lore_entries','lore_heads','batch_ops','batch_heads','batch_queue'])
  assert.equal(sql.prepare('SELECT count(*) n FROM '+tbl+' WHERE '+(tbl==='books'?'id':'book')+'<>?').get(id).n,0);
});
test('未升级的旧队列保存、恢复和采用时保留真实审核来源与锁',async()=>{
 const {db,sql}=fixture();
 await source(db);
 sql.exec("UPDATE batch_queue SET audit=json_remove(audit,'$.__qiyeV4')");
 sql.exec("DELETE FROM batch_ops WHERE requestId LIKE 'history:%'");
 const file=await read(db);
 const copy=await restoreArchive(db,owner,file);
 const row=await batchList(db,owner,{id:copy.id});
 assert.equal(row.locked,true);
 assert.equal(row.items[0].review.checked,false);
 assert.equal(row.items[0].review.status,'ready');
 assert.equal(row.items.length,2);
 const result=await batchWrite(db,owner,'qiye_batch_approve',{
  id:copy.id,rev:copy.rev,queueRev:copy.queueRev,requestId:"adoptLegacy",from:2,to:3
 });
 assert.equal(result.official,3);
 assert.equal(result.locked,true);
 assert.deepEqual(await read(db),file);
});
