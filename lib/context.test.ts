import assert from "node:assert/strict";
import {test} from "node:test";
import {bookBase,validate,brief,type Note,type Chapter} from "./story";
import {buildContext} from "./context";
import type {Lore} from "../db/lore";

const note=(kind:string,key:string,value:string,extra:Partial<Note>={}):Note=>({kind,key,value,quote:"下雨",...extra});
const canon:Lore[]=[
  {scope:"canon",key:"P01",name:"白辛",aliases:["店主"],fields:{身份:"看守旧书铺"},kind:"角色"},
  {scope:"canon",key:"D01",name:"表达",aliases:[],fields:{要求:"保持克制"},kind:"创作约束"},
  {scope:"canon",key:"R01",name:"时间",aliases:[],fields:{要求:"一日只开一次"},kind:"规则"},
  {scope:"plan",key:"V01",name:"卷末",aliases:[],fields:{剧透:"尚未决定的结局"},kind:"计划"}
];
function book(n=1){
  const b=bookBase("山雨");
  for(let i=1;i<=n;i++){
    const id=String(i).padStart(2,"0");
    const notes=[note("状态","S"+id,JSON.stringify({记录:"快照标记"+i+"号",天气:"阴".repeat(780)})),
      note("事件","E"+id,"在门口等雨停")];
    if(i===1)notes.push(note("认知","K01","他知道保险柜口令",{who:"白辛"}),
      note("伏笔","F01","账本夹着什么？",{stage:"埋设"}),
      note("状态","P01","左臂无力"),
      note("事件","E00","古琴落在桑树下"));
    b.ids.push(id);
    b.chapters[id]={title:"下雨"+i,body:"下雨了，他在门口等雨停。",notes};
  }
  b.loreRev=3;
  validate(b);
  return b;
}

test("120 章只保留最新快照，靠别名、人物、编号或正文关键词召回远期记忆，输入不被修改",()=>{
  const b=book(120);
  const before=JSON.stringify(b);
  for(const inst of ["让店主回到店里。","白辛知道什么？","P01","取出保险柜","K01"]){
    const {prompt}=buildContext(b,120,inst,"续写",{canon});
    assert.match(prompt,/他知道保险柜口令/);
    assert.match(prompt,/快照标记120号/);
    assert.equal(prompt.split("快照标记").length,2);
    assert.match(prompt,/账本夹着什么/);
    assert.ok(prompt.length<10000);
  }
  const result=buildContext(b,120,"店主去找古琴","续写",{canon});
  assert.match(result.prompt,/古琴落在桑树下/);
  assert.match(result.prompt,/看守旧书铺/);
  assert.match(result.prompt,/保持克制/);
  assert.match(result.prompt,/一日只开一次/);
  assert.ok(result.sources.some(x=>x.includes("白辛")));
  assert.equal(before,JSON.stringify(b));
  console.log("120 chapters, prompt chars="+result.prompt.length);
});

test("分类预算互不挤占，重复状态只有当前值，有指名的人物优先于近期不相干记录",()=>{
  const b=book(120);
  b.chapters["120"].notes.push(
    note("状态","P01","左臂恢复"),
    ...Array.from({length:400},(_,i)=>note("认知","L"+i,"远山".repeat(60),{who:"路人"+i}))
  );
  const out=buildContext(b,120,"店主的近况","续写",{canon});
  assert.match(out.prompt,/他知道保险柜口令/);
  assert.match(out.prompt,/左臂恢复/);
  assert.doesNotMatch(out.prompt,/左臂无力/);
  assert.match(out.prompt,/账本夹着什么/);
  assert.ok(out.prompt.length<10000);
});

test("改写优先采用手改稿，限制后文与未授权计划，旧书设定和认可样文仍可用",()=>{
  const b=book(3);
  b.extra.push(note("计划","V02","私密细纲"),note("设定","工作场所","远山路"));
  b.chapters["01"].notes.push(note("计划","V03","旧计划"));
  b.chapters["02"].body="下雨，已保存原稿。";
  b.chapters["03"].body="下雨，后文剧透。";
  const draft={title:"手动修改",body:"雨点已经停了。",notes:[]};
  const {prompt,warnings}=buildContext(b,1,"改写","改写",{draft,canon,plan:"只写前三拍",styleSamples:["旧书的风格"]});
  assert.match(prompt,/远山路/);
  assert.match(prompt,/雨点已经停了/);
  assert.match(prompt,/只写前三拍/);
  assert.match(prompt,/旧书的风格/);
  assert.doesNotMatch(prompt,/后文剧透|已保存原稿|尚未决定的结局|私密细纲|旧计划|快照标记[23]号/);
  assert.deepEqual(warnings,[]);
  assert.match(brief(b,1,"","改写"),/已保存原稿/);
});

test("仅衔接目标之前的连续待审稿，分开标注定稿和暂态，单次指令不会跟随批次",()=>{
  const b=book();
  b.orders=[{scope:"下一章",anchor:"01",note:"只在第二章"}];
  const draft=(n:number):Chapter & {chapterNo:number;snapshot:Record<string,unknown>}=>({
    chapterNo:n,title:"候选"+n,body:"待审文本"+n,notes:[note("事件","X"+n,"临时事件"+n)],snapshot:{位置:"暂态"+n}
  });
  const {prompt}=buildContext(b,2,"","续写",{pending:[draft(2),draft(3)]});
  assert.match(prompt,/定稿第1章/);
  assert.match(prompt,/待审衔接第2章/);
  assert.match(prompt,/待审文本2/);
  assert.match(prompt,/暂态2/);
  assert.doesNotMatch(prompt,/待审文本3|暂态3|临时事件3|只在第二章/);
  assert.throws(()=>buildContext(b,3,"","续写",{pending:[draft(3)]}),/补齐/);
  assert.throws(()=>buildContext(b,-1,"","续写"),/章号/);
  b.pending=true;
  assert.match(brief(b,1,"","续写"),/待审衔接第1章/);
  assert.throws(()=>buildContext(b,2,"","续写",{pending:[draft(2)]}),/补齐/);
});

test("v3 回归样本：120 章、每章一条约 800 字的快照，指令未提供记忆编号",()=>{
  const b=bookBase("隔离检验","test");
  for(let n=1;n<=120;n++){
    const suffix=String(n).padStart(2,"0"),id="chapter-"+suffix;
    const notes:Note[]=[{kind:"事件",key:"E"+suffix,value:"在门口等雨停。",quote:"等雨停"}];
    if(n===1)notes.push({kind:"认知",who:"店主",key:"K01",value:"他知道保险柜口令",quote:"我知道口令。"});
    notes.push({kind:"状态",key:"S"+suffix,value:JSON.stringify({
      位置:"店门口",天气:"雨",时间:n,场景:"场".repeat(780)
    }),quote:"等雨停"});
    b.ids.push(id);
    b.chapters[id]={title:"雨",body:n===1?"店主说：“我知道口令。”他在门口等雨停。":"他在门口等雨停。",notes};
  }
  validate(b);
  const prompt=brief(b,120,"让店主回到店里，取出保险柜里的东西。","续写");
  console.log("v3 comparison, chars="+prompt.length);
  assert.match(prompt,/他知道保险柜口令/);
  assert.equal(prompt.split("场".repeat(780)).length-1,1);
  assert.ok(prompt.length<5000);
});
