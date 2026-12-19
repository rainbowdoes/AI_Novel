import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {bookBase,add} from '../lib/story.ts';
import {persistBook} from './persist.ts';
import {readPublication} from './publication.ts';
import {batchWrite} from './batch.ts';
import {publicHash,renderReadme} from '../lib/publication.mjs';

function setup(t){
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 for(const file of readdirSync('drizzle').filter(s=>s.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
 return {
  prepare(q){
   const stmt=sql.prepare(q);
   return {args:[],bind(...args){this.args=args;return this},
     run(){return {results:stmt.all(...this.args)}},async all(){return this.run()},
     async first(k){const row=stmt.get(...this.args);return k?row?.[k]??null:row??null}};
  }, async batch(commands){
   sql.exec('BEGIN');
   try{const result=commands.map(c=>c.run());sql.exec('COMMIT');return result}
   catch(e){sql.exec('ROLLBACK');throw e}
  }
 };
}
const ch={title:"港口",body:"船靠岸了。\n\n  一只灯亮着。\n",notes:[{kind:"事件",key:"秘密键",value:"秘密记忆",quote:"船靠岸了"}]};
test("同步清单和章节仅允许输出当前定稿与当前独立待审的公开文字",async t=>{
 const db=setup(t),id="sync", owner="local";
 const b=bookBase("岛|潮",id);
 b.rules="秘密规则";b.extra=[{kind:"计划",key:"秘密计划",value:"秘密结局",quote:""}];
 add(b,ch);b.pending=false;add(b,{title:"秘密试稿",body:"秘密草稿",notes:[]},1,true);
 await persistBook(db,owner,b);
 const draft={...ch,chapterNo:2,title:"城外",snapshot:{地名:"秘密伏笔"},snapshotQuote:"船靠岸了",audit:{summary:"秘密审计",passed:true}};
 const write=(op,p,queueRev)=>batchWrite(db,owner,"qiye_batch_"+op,{...p,rev:1,id,queueRev,requestId:"req"+queueRev});
 await write("draft",draft,0);
 const list=()=>readPublication(db,owner,{id});
 const part=chapter=>readPublication(db,owner,{id,chapter});
 const m=await list(),one=await part(1),two=await part(2);
 assert.doesNotMatch(JSON.stringify([m,one,two]),/秘密/);
 assert.equal(one.content,"第 1 章　港口\n【已定稿】\n\n"+ch.body);
 assert.equal(two.content,"第 2 章　城外\n【待审稿】\n\n"+ch.body);
 assert.equal(renderReadme(JSON.parse(m.manifest)),m.readme);
 assert.match(m.readme,/岛&#124;潮/);
 assert.equal(JSON.parse(m.manifest).chapters[1].sha256,await publicHash(two.content));
 await assert.rejects(()=>readPublication(db,"other",{id}),/不存在/);
 await assert.rejects(()=>readPublication(db,owner,{id,scope:"plan"}));
 await write("draft",{...draft,body:"船靠岸了。修订。"},1);
 assert.notEqual((await part(2)).sha256,two.sha256);
 await write("approve",{from:2,to:2},2);
 const official=await part(2);
 assert.equal(official.path,two.path);
 assert.match(official.content,/已定稿/);
 assert.doesNotMatch(JSON.stringify(await list()),/秘密|待审稿】/);
});
test("单章待采用、撤回草稿和历史主线不会跟随正文同步",async t=>{
 const db=setup(t),owner="preview",id="book";
 const b=bookBase("测试",id);add(b,ch);
 await persistBook(db,owner,b);
 const list=()=>readPublication(db,owner,{id});
 assert.equal(JSON.parse((await list()).manifest).chapters.length,0);
 b.pending=false;b.rev=1;await persistBook(db,owner,b);
 const before=await list();
 await batchWrite(db,owner,"qiye_batch_draft",{id,rev:2,queueRev:0,requestId:"add",...ch,chapterNo:2,
  snapshot:{地点:"码头"},snapshotQuote:"船靠岸了",audit:{passed:true,summary:"通过"}});
 await batchWrite(db,owner,"qiye_batch_discard",{id,rev:2,queueRev:1,chapterNo:2,requestId:"discard"});
 assert.deepEqual(await list(),before);
 await assert.rejects(()=>readPublication(db,owner,{id,chapter:2}),/未找到/);
});
