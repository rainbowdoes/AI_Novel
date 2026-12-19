import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {exportArchive,restoreArchive} from './backup.ts';
import {batchWrite,batchList} from './batch.ts';
import {getState} from './lore.ts';
import {demo} from '../lib/story.ts';
import {persistBook} from './persist.ts';

function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+f,'utf8'));
 const db={
  prepare(q){
   const stm=sql.prepare(q);
   return {params:[],bind(...p){this.params=p;return this},async all(){return this.run()},
    async first(k){const v=stm.get(...this.params);return k?v?.[k]??null:v??null},run(){return {results:stm.all(...this.params)}}}
  },
  async batch(tasks){sql.exec('BEGIN');try{const r=tasks.map(t=>t.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}
 };
 return {sql,db};
}
const owner='writer',id='ai-book';
async function setup(rules=''){
 const f=fixture();
 await persistBook(f.db,owner,{...demo(),id,rules});
 const book=async()=>(await getState(f.db,owner,id)).book;
 const run=async(action,p)=>{
  const {rev,queueRev}=await batchList(f.db,owner,{id});
  return batchWrite(f.db,owner,'qiye_batch_'+action,{id,rev,queueRev,requestId:'op'+action+queueRev,...p});
 };
 const draft=(n,body,extra={})=>({chapterNo:n,title:'第'+n+'稿',body,notes:[{kind:'事件',key:'E'+n,value:'发生',quote:body.slice(0,6)}],
  snapshot:{章:n},snapshotQuote:body.slice(0,6),audit:{passed:true,summary:'已核对'},...extra});
 return {...f,book,run,draft};
}

test('阅读位置单独保存并覆盖存档，无效值被忽略',async()=>{
 const {sql,book}=await setup();
 const b=await book(),[a,c]=b.ids;
 sql.prepare('UPDATE reading_state SET pos=?,read=?,marks=? WHERE owner=? AND book=?').run(c,2,JSON.stringify([c,'ghost']),owner,id);
 let v=await book();
 assert.equal(v.pos,c);assert.equal(v.read,2);assert.deepEqual(v.marks,[c]);assert.equal(v.rev,b.rev);
 sql.prepare('UPDATE reading_state SET pos=?,read=?,marks=? WHERE owner=? AND book=?').run('ghost',999,'not json',owner,id);
 v=await book();
 assert.equal(v.pos,b.pos);assert.equal(v.read,b.ids.length);assert.deepEqual(v.marks,b.marks);
 assert.ok(a);
});

test('待审稿摘要随转正写入章摘要，并随完整备份往返',async()=>{
 const {db,book,run,draft}=await setup();
 const n=(await book()).ids.length+1;
 const r=await run('draft',draft(n,'灯塔下站着一个陌生人，他手里拿着那封退回的信。',{summary:'陌生人带着退信出现在灯塔下。'}));
 assert.equal(r.review.status,'ready');
 assert.equal((await batchList(db,owner,{id})).items[0].summary,'陌生人带着退信出现在灯塔下。');
 const file=await exportArchive(db,owner,{id,rev:(await book()).rev,loreRev:0});
 assert.equal(file.queue[0].summary,'陌生人带着退信出现在灯塔下。');
 await run('approve',{from:n,to:n});
 const b=await book();
 assert.equal(b.summaries[b.ids[n-1]],'陌生人带着退信出现在灯塔下。');
 const copy=await restoreArchive(db,owner,file);
 const restored=await exportArchive(db,owner,{id:copy.id,rev:copy.rev,loreRev:0});
 assert.equal(restored.queue[0].summary,'陌生人带着退信出现在灯塔下。');
 const full=await exportArchive(db,owner,{id,rev:b.rev,loreRev:0});
 const again=await restoreArchive(db,owner,full);
 assert.deepEqual((await getState(db,owner,again.id)).book.summaries,b.summaries);
});

test('禁词拦截转正；篇幅偏离只提示',async()=>{
 const {db,book,run,draft}=await setup('禁词：嘴角上扬');
 const n=(await book()).ids.length+1;
 const r=await run('draft',draft(n,'他嘴角上扬，把信推回桌面。'));
 assert.equal(r.review.status,'blocked');
 assert.ok(r.review.issues.some(x=>/程序检查：出现禁词：嘴角上扬/.test(x)));
 assert.ok(r.review.warnings.some(x=>/字/.test(x)));
 await assert.rejects(()=>run('approve',{from:n,to:n}));
 const ok=await run('draft',draft(n,'他笑了笑，把信推回桌面。'));
 assert.equal(ok.review.status,'ready');
 assert.equal((await batchList(db,owner,{id})).items[0].review.status,'ready');
});

test('导演保存可单独更新章摘要，不能顺带改正文',async()=>{
 const {db,book}=await setup();
 const b=await book();
 const rev=(await persistBook(db,owner,{...b,summaries:{[b.ids[0]]:'小满收到退信。'}},true)).rev;
 const v=await book();assert.equal(v.rev,rev);assert.equal(v.summaries[b.ids[0]],'小满收到退信。');
 const changed=structuredClone(v);changed.chapters[v.ids[0]].body+='多一句。';changed.summaries={};
 await assert.rejects(()=>persistBook(db,owner,changed,true),/不能修改正文/);
 await assert.rejects(()=>persistBook(db,owner,{...v,summaries:{ghost:'x'}},true),/章摘要/);
});
