import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {writeLore,getState,loreRead,profileFor} from './lore.ts';
import {dispatchBatch} from './batch.ts';
import {chapterBrief,workshopCall} from './director.ts';
import {persistBook} from './persist.ts';
import {blankPlan} from '../lib/workshop.ts';
import {writingTask,draftAudit,collectDraft} from '../lib/director.ts';
import {bookBase,add} from '../lib/story.ts';

const owner='preview',id='director-test';
const approvedRule={scope:'canon',kind:'规则',key:'R01',name:'钟楼',aliases:[],fields:{规则:'每天只能敲一次'}};
const reserved={scope:'plan',kind:'计划',key:'V01',name:'远期安排',aliases:[],fields:{底稿:'钟声唤醒潜藏的船队'}};
const outline=(approved=0,chapter=1)=>({...blankPlan(chapter),arc:'秘密交接',scene:'两人在码头相遇',
  beats:['递出包裹','抵达密室'],approved,from:1,to:1});
const scene=text=>({title:'夜雨',body:text+'。',notes:[{kind:'事件',key:'交接',value:text,quote:text}]});

// Every test gets a fresh private in-memory database. No Worker, AI or network calls.
async function fixture(t){
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  for(const file of readdirSync('drizzle').filter(s=>s.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
  const db={
    prepare(q){
      const stmt=sql.prepare(q);
      return {args:[],bind(...args){this.args=args;return this},
        run(){return {results:stmt.all(...this.args)}},async all(){return this.run()},
        async first(k){const row=stmt.get(...this.args);return k?row?.[k]??null:row??null}};
    },
    async batch(commands){
      sql.exec('BEGIN');
      try{const result=commands.map(c=>c.run());sql.exec('COMMIT');return result}
      catch(e){sql.exec('ROLLBACK');throw e}
    }
  };
  const profile={...profileFor(bookBase('夜雨',id)),genre:'悬疑',style:'简洁留白'};
  await writeLore(db,owner,'init',{id,rev:0,loreRev:0,entries:[approvedRule,reserved],profile,requestId:'init'});
  const book=async()=>(await getState(db,owner,id)).book;
  const brief=async n=>chapterBrief(db,owner,await book(),n,'续写');
  const facts=async()=>(await loreRead(db,owner,{id,scope:'facts'})).items;
  const queue=()=>dispatchBatch(db,owner,'qiye_batch_list',{id});
  const save=async(record,confirm=false,rev)=>workshopCall(db,owner,'qiye_workshop_save',{id,record,confirm,rev:rev??(await book()).rev});
  const unlock=async()=>{
    const {rev,loreRev}=await book();
    return writeLore(db,owner,'commit',{id,rev,loreRev,entries:[],gate:'unlock',requestId:'unlock'});
  };
  let seq=0;
  const enqueue=async(chapterNo,text)=>{
    const {rev,queueRev}=await queue();
    return dispatchBatch(db,owner,'qiye_batch_draft',{id,rev,queueRev,chapterNo,requestId:'draft'+ ++seq,...scene(text),
      snapshot:{地点:text},snapshotQuote:text,audit:{passed:true,summary:'校验样例'}});
  };
  return {db,book,brief,facts,queue,save,unlock,enqueue};
}

test('执笔锁内只能改导演工作区，正文、档案、主线及锁状态均保持不变',async t=>{
  const {db,book,brief,facts}=await fixture(t);
  const original=await book();
  await assert.rejects(()=>brief(1),/锁定/);
  const next={...original,workshop:{chapters:[outline()]}};
  await persistBook(db,owner,next,true);
  const saved=await book();
  assert.deepEqual(saved,{...next,rev:original.rev+1});
  assert.equal(saved.locked,true);
  await assert.rejects(()=>persistBook(db,owner,next,true),/版本冲突/);
  await assert.rejects(()=>persistBook(db,owner,{...saved,title:'越权改名'},true),/正文和档案/);
  await assert.rejects(()=>persistBook(db,owner,{...saved,locked:false},true),/正文和档案/);
  const changed=structuredClone(saved);
  add(changed,scene('越权正文'));
  await assert.rejects(()=>persistBook(db,owner,changed,true),/正文和档案/);
  await assert.rejects(()=>persistBook(db,owner,changed),/锁定/);
  assert.deepEqual(await book(),saved);
  assert.deepEqual(await facts(),[]);
});

test('MCP 沙盘防跳级、防旧版本、跨账号和无授权改批次，上游修改触发重审',async t=>{
  const {db,save,book}=await fixture(t);
  const read=(user=owner)=>workshopCall(db,user,'qiye_workshop_read',{id,chapter:1});
  assert.equal((await read()).record,null);
  await assert.rejects(()=>save(outline(3),true),/逐项/);
  await assert.rejects(()=>save(outline(1)),/确认/);
  const first=await save(outline(1),true);
  assert.equal(first.locked,true);
  await assert.rejects(()=>save(outline(3),true),/逐项/);
  await assert.rejects(()=>save(outline(2),true,1),/更新/);
  await save(outline(2),true);
  await save(outline(3),true);
  assert.deepEqual((await read()).record,outline(3));
  assert.equal((await save(outline(3))).unchanged,true);
  await assert.rejects(()=>save({...outline(3),to:2}),/确认/);
  await assert.rejects(()=>save({...outline(3),arc:'另一微卷'},true),/逐项/);
  await assert.rejects(()=>read('another'),/未找到/);
  await save({...outline(3),from:2,to:2},true);
  assert.equal((await read()).record.from,2);
  assert.equal((await book()).locked,true);
});

test('只注入已审定的当章节拍与正式设定，幕后计划不泄漏，部分节拍不能整章提交',async t=>{
  const {db,save,book,unlock,brief,facts}=await fixture(t);
  await save(outline(1),true);
  await save(outline(2),true);
  await unlock();
  const old=await book();
  const unapproved=await brief(1);
  assert.match(unapproved.prompt,/每天只能敲一次/);
  assert.doesNotMatch(unapproved.prompt,/秘密交接|递出包裹|唤醒潜藏的船队/);
  assert.ok(unapproved.warnings.some(s=>s.includes('尚未审定')));
  await save(outline(3),true);
  await assert.rejects(()=>chapterBrief(db,owner,old,1,''),/版本已更新/);
  const active=await brief(1);
  assert.equal(active.partial,true);
  assert.match(active.prompt,/秘密交接/);
  assert.match(active.prompt,/递出包裹/);
  assert.doesNotMatch(active.prompt,/抵达密室|唤醒潜藏的船队/);
  const b=await book();
  add(b,scene('递出包裹'));
  await assert.rejects(()=>persistBook(db,owner,b),/部分节拍/);
  assert.deepEqual(await facts(),[]);
});

test('跨页读取连续待审前缀，缺章或前文返工时阻断，取材不会写入正式事实',async t=>{
  const {book,brief,unlock,queue,enqueue,facts}=await fixture(t);
  await unlock();
  const initial=await book();
  await assert.rejects(()=>brief(2),/缺章/);
  for(let n=1;n<=11;n++)await enqueue(n,'待审现场'+n+'号');
  const originalQueue=await queue();
  const target=await brief(12);
  assert.deepEqual(target.temporary,Array.from({length:11},(_,i)=>i+1));
  assert.match(target.prompt,/待审现场11号/);
  assert.match(target.prompt,/待审衔接/);
  assert.doesNotMatch((await brief(11)).prompt,/待审现场11号/);
  await assert.rejects(()=>brief(13),/缺章/);
  assert.deepEqual(await book(),initial);
  assert.deepEqual(await queue(),originalQueue);
  assert.equal(originalQueue.official,0);
  assert.equal(originalQueue.total,11);
  await enqueue(1,'返工后换地点');
  await assert.rejects(()=>brief(3),/复核/);
  assert.match((await brief(2)).prompt,/返工后换地点/);
  assert.deepEqual(await facts(),[]);
});

test('手改稿优先、增量拼接保留原题与记忆、拒绝重复前文和无效引句，读者盲审仅见正文',()=>{
  const b=bookBase('幕后书名');
  b.style='隐藏文风目标';
  b.workshop={chapters:[outline(3)]};
  const before=scene('手改的第一段'),incoming={...scene('新增第二段'),title:'临时标题'};
  const task=writingTask(b,0,'仅承接上一段','续写',[approvedRule,reserved],before);
  assert.match(task.prompt,/手改的第一段/);
  assert.match(task.prompt,/只交付批准范围内的新节拍片段/);
  const after=collectDraft(before,incoming,true);
  assert.equal(after.title,before.title);
  assert.equal(after.body,'手改的第一段。\n\n新增第二段。');
  assert.deepEqual(after.notes,[...before.notes,...incoming.notes]);
  assert.deepEqual(collectDraft(before,incoming,false),incoming);
  assert.throws(()=>collectDraft(before,after,true),/重复/);
  assert.throws(()=>collectDraft(before,{...incoming,body:'找不到引文'},true),/引句/);
  after.notes[0].value='内部动作注解';
  const blind=draftAudit(b,0,after,'读者盲审',task.prompt);
  assert.ok(blind.includes(after.body));
  assert.doesNotMatch(blind,/内部动作注解|幕后书名|隐藏文风目标|秘密交接|每天只能敲一次|仅承接上一段/);
  assert.match(draftAudit(b,0,after,'文学审稿',task.prompt),/隐藏文风目标/);
  assert.match(draftAudit(b,0,after,'逻辑审稿',task.prompt),/内部动作注解/);
});

test("网页保存不能跳过审批，部分节拍试稿不能通过采用分支转正",async t=>{
 const {db,save,book,unlock}=await fixture(t);
 await assert.rejects(async()=>persistBook(db,owner,{...await book(),workshop:{chapters:[outline(3)]}},true),/逐项/);
 for(const step of [1,2,3])await save(outline(step),true);
 await unlock();
 const v=await book();
 add(v,scene("第一拍"),0,true);
 await persistBook(db,owner,v);
 const b=await book();
 const {adopt}=await import("../lib/story.ts").then(x=>x.default||x);
 adopt(b,0);
 await assert.rejects(()=>persistBook(db,owner,b),/部分节拍/);
});
