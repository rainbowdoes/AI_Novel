import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dispatchLore} from './dispatch.ts';
import {getState,guardSave,canon,sortEntries,digest,profileFor} from './lore.ts';
import {demo,add,validate} from '../lib/story.ts';
import {contracts} from '../lib/lore-contract.ts';
const entry={key:"C1",name:"资料条目",kind:"角色",aliases:["别名"],fields:{身份:"单测"} ,scope:"canon"};
const plan={key:"P1",name:"后台",kind:"计划",aliases:[],fields:{草稿:"隐藏"} ,scope:"plan"};
const source=process.env.LORE_FIXTURE?JSON.parse(readFileSync(process.env.LORE_FIXTURE,'utf8')):{id:"T01",profile:profileFor(demo()),requestId:"t01",rev:0,loreRev:0,entries:[entry,plan]};
const {id,profile,entries}=source;
const target=entries.find(e=>e.kind==="角色");
const sql=new DatabaseSync(':memory:');
const db={
 prepare(q){
  const stm=sql.prepare(q);
  return {params:[],bind(...p){this.params=p;return this},async all(){return {results:stm.all(...this.params)}},async first(k){const v=stm.get(...this.params);return k?v?.[k]??null:v??null},run(){return {results:stm.all(...this.params)}}}
 },async batch(tasks){sql.exec('BEGIN');try{const result=tasks.map(t=>t.run());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}
};
const read=(q={},owner='preview')=>dispatchLore(db,owner,'qiye_lore_read',{id,...q});
const create=(d=source)=>dispatchLore(db,'preview','qiye_init_book',d);
const commit=(p={})=>dispatchLore(db,'preview','qiye_lore_commit',{id,rev:1,loreRev:1,requestId:"patch1",entries:[{...target,fields:{...target.fields,标注:"已更新"}}],...p});
const schemas=readdirSync("drizzle").filter(s=>s.endsWith('.sql')).sort();
const original=demo();original.rev=2;
test("增量迁移保留旧书和书架",async()=>{
 sql.exec(readFileSync('drizzle/'+schemas[0],'utf8'));
 sql.prepare("INSERT INTO books VALUES(?,?,?,?,?,?,?)").run('preview','demo',2,original.title,original.genre,3,1);
 sql.prepare("INSERT INTO pages VALUES(?,?,?,?)").run('preview','demo',0,JSON.stringify(original));
 for(const file of schemas.slice(1))sql.exec(readFileSync('drizzle/'+file,'utf8'));
 const {book}=await getState(db,"preview","demo");
 validate(book);guardSave(book,original);assert.deepEqual(book,original);assert.equal(book.ids.length,3);assert.equal(contracts.length,3)
});
test("全量建书、逐字段双读、内容摘要、状态锁与空事实",async()=>{
 const r=await create();assert.equal(r.rev,1);assert.equal(r.loreRev,1);assert.ok(r.locked);
 assert.equal(r.digest,await digest({id,profile,entries:sortEntries(entries),locked:true}));
 const v=await read({scope:'status'});
 assert.deepEqual(v.profile,profile);assert.equal(v.state.chapters+v.state.trials+v.state.facts+v.state.ids.length+Number(v.state.pending),0);
 const {book}=await getState(db,'preview',id);assert.throws(()=>guardSave(book,book),/锁/);assert.deepEqual(book.extra,[]);
 for(const scope of ['canon','plan']){
 const xs=(await read({scope,limit:60})).items;assert.deepEqual(xs,sortEntries(entries.filter(e=>e.scope===scope)));
 for(const x of xs)assert.deepEqual((await read({scope,key:x.key})).items,[x])
 }
 const facts=await read({scope:"facts"});assert.equal(facts.total,0);
 if(process.env.LOCAL_QA_SQL){
 let out='';
 for(const t of ['books','pages','lore_heads','lore_entries','lore_ops']){
 const columns=sql.prepare('PRAGMA table_info('+t+')').all().map(c=>c.name);
 for(const r of sql.prepare('SELECT '+columns.map(c=>'quote('+c+') AS '+c).join(',')+' FROM '+t).all())out+='INSERT INTO '+t+' ('+columns.join(',')+') VALUES ('+columns.map(c=>r[c]).join(',')+');\n';
 }
 writeFileSync(process.env.LOCAL_QA_SQL,out)
 }
});
test("角色、能力、地点和别名精确检索，默认不返回计划",async()=>{
 for(const x of entries.filter(x=>x.scope==="canon")){
 const q={kind:x.kind,name:x.aliases[0]||x.name};assert.deepEqual((await read(q)).items,[x]);
 }
 assert.equal((await read({key:entries.find(e=>e.scope==="plan").key})).total,0);
 assert.equal((await read({name:"不匹配"})).total,0);
 assert.ok((await read({indexOnly:true})).items.every(v=>!("fields" in v)));
});
test("拒绝匿名、跨账号、伪造事实和计划跨区",async()=>{
 await assert.rejects(()=>read({},''));await assert.rejects(()=>read({},'other'));
 await assert.rejects(()=>commit({entries:[{...target,scope:'facts'}]}));
 await assert.rejects(()=>commit({entries:[{...target,key:entries.find(e=>e.scope==='plan').key}]}));
 assert.equal((await read()).rev,1)
});
test("相同请求重放、不同载荷冲突、已存在作品拒绝覆盖",async()=>{
 assert.equal((await create()).replayed,true);
 await assert.rejects(()=>create({...source,profile:{...profile,title:"重名"}}));
 await assert.rejects(()=>create({...source,requestId:"another"}));assert.equal((await read()).rev,1);
});
test("旧客户端清单映射同一接口，不能误写正文",async()=>{
 const other={...source,id:"legacy01"};
 const pre=await dispatchLore(db,'preview','qiye_brief',{id:other.id,chapter:0,instruction:"init:preflight"});assert.equal(pre.exists,false);
 const reply=await dispatchLore(db,'preview','qiye_draft',{id:other.id,chapter:0,rev:0,trial:false,answer:JSON.stringify({operation:"qiye_init_book",payload:other})});
 assert.equal(reply.rev,1);
 assert.equal((await dispatchLore(db,'preview','qiye_brief',{id:other.id,chapter:0,instruction:'{"scope":"status"}'})).state.chapters,0);
 await assert.rejects(()=>dispatchLore(db,"preview","qiye_draft",{id:"legacy01",rev:1,chapter:0,trial:false,answer:"{}"}))
});
test("故障注入回滚整笔，回执不会残留",async()=>{
 sql.exec("CREATE TRIGGER qa_abort BEFORE INSERT ON lore_entries BEGIN SELECT RAISE(ABORT, 'qa'); END;");
 await assert.rejects(()=>commit());assert.equal((await read()).loreRev,1);assert.equal(sql.prepare("SELECT COUNT(*) n FROM lore_ops WHERE book=?").get(id).n,1);sql.exec("DROP TRIGGER qa_abort");
});
test("部分提交不污染其他条目、重试幂等、拒绝过期双版本",async()=>{
 const next=await commit();assert.equal(next.rev,2);assert.equal(next.loreRev,2);
 assert.ok((await commit()).replayed);
 assert.equal((await read({key:target.key})).items[0].fields.标注,"已更新");
 assert.equal((await read({scope:'plan'})).total,entries.filter(e=>e.scope==='plan').length);
 await assert.rejects(()=>commit({requestId:'wrongbook',rev:1,loreRev:2}));
 await assert.rejects(()=>commit({requestId:'wronglore',rev:2,loreRev:1}));
 assert.equal((await read()).rev,2)
});
test("独立整书修订不递增设定版本，确认前不投射事实",async()=>{
 const {book:b}=await getState(db,"preview",id);b.rev++;b.locked=false;
 add(b,{title:"测试",body:"隔离样本",notes:[{kind:"事件",key:"测试",value:"样本",quote:"隔离样本"}]});
 const persist=()=>{sql.prepare("UPDATE lore_heads SET locked=0 WHERE book=?").run(id);sql.prepare("UPDATE books SET rev=? WHERE id=?").run(b.rev,id);sql.prepare("UPDATE pages SET data=? WHERE book=?").run(JSON.stringify(b),id)};
 persist();const r=await read({scope:"facts"});assert.equal(r.total,0);assert.deepEqual([r.rev,r.loreRev],[3,2]);b.pending=false;b.rev++;persist();assert.equal((await read({scope:"facts"})).total,1);
 assert.deepEqual((await getState(db,'preview','demo')).book,original)
});

