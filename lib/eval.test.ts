// Golden-set checks for the writing pipeline: retrieval, budgets and repairs.
// They pin behaviour that silently degrades long books when changed.
import {test} from "node:test";
import assert from "node:assert/strict";
import {buildContext,estimateTokens,planningFacts} from "./context";
import {writingTask} from "./director";
import {locateQuote} from "./parse";
import {bookBase,add,type Book} from "./story";
import type {Lore} from "../db/lore";

function longBook(n:number){
  const b=bookBase("长篇","eval");b.length="约 2000 字";b.voice="第三人称";
  b.summaries={};
  for(let i=1;i<=n;i++){
    const body=("第"+i+"章的正文，小满在雾港追查旧信。").repeat(60)+"\n章末线索编号"+i+"。";
    const id=add(b,{title:"第"+i+"回",body,notes:[{kind:"事件",key:"线索"+i,value:"发现线索"+i,quote:"章末线索编号"+i}]});
b.summaries[id]="小满找到线索"+i+"，"+"她在码头和灯塔之间往返，询问每一个可能见过寄信人的老人，最后决定继续追查。".repeat(2);
  }
  b.pending=false;
  return b;
}
const lore=(key:string,kind:Lore["kind"],name:string,fields:Record<string,string>,aliases:string[]=[]):Lore=>({key,scope:"canon",kind,name,aliases,fields});

test("检索：指令点名的罕见设定被选入，无关设定不进入",()=>{
  const b=longBook(3);
  const canon=[
    lore("P01","角色","沈青梧",{身份:"灯塔看守人，左手有旧伤"}),
    lore("P02","地点","盐仓",{描述:"废弃的盐仓，地下有暗道"}),
    lore("P03","机构","海关总署",{职责:"管理港口税务"})
  ];
  const ctx=buildContext(b,3,"让沈青梧带小满去盐仓的暗道","续写",{canon});
  assert.match(ctx.user,/沈青梧/);assert.match(ctx.user,/盐仓/);
  assert.doesNotMatch(ctx.user,/海关总署/);
});

test("创作约束全文保留，从不截断；超长时提醒",()=>{
  const b=longBook(2);
  const long="禁词：嘴角上扬\n"+"每章都必须保持第三人称限知视角，不写上帝视角的旁白。".repeat(260);
  const ctx=buildContext(b,2,"","续写",{canon:[lore("R01","创作约束","全书约束",{要求:long})],scale:0.4});
  assert.ok(ctx.user.includes(long),"约束原文完整");
  assert.ok(ctx.warnings.some(w=>/创作约束共/.test(w)));
});

test("前情提要：近期逐章，早期按十章折叠，第 50 章仍知道第 1–10 章",()=>{
  const b=longBook(50);
  const ctx=buildContext(b,50,"","续写",{scale:1});
  const recap=ctx.user.split("\n\n").find(s=>s.startsWith("【前情提要"))!;
  assert.ok(recap,"有前情提要");
  assert.match(recap,/第1–10章：/);
  assert.match(recap,/第48章：/);
  assert.doesNotMatch(recap,/第50章：/,"最近两章用原文，不重复摘要");
  assert.ok(ctx.sources.some(s=>/早期按卷折叠/.test(s)));
});

test("上下文档位：材料随档位单调增长，8K 档在预算内",()=>{
  const b=longBook(30);
  const canon=Array.from({length:30},(_,i)=>lore("L"+String(i).padStart(2,"0"),"地点","地点"+i,{描述:("雾港第"+i+"处地点，与小满的旧信有关。").repeat(40)}));
  const t=[0.4,1,2.2].map(scale=>writingTask(b,30,"小满去地点3和地点7","续写",canon,undefined,[],{scale}).tokens);
  assert.ok(t[0]<t[1]&&t[1]<t[2],"tokens "+t.join("/"));
  assert.ok(t[0]<8000*0.8,"8K 档估算 "+t[0]+" tokens");
  assert.equal(estimateTokens("雾港abc"),Math.ceil(2*0.75+3*0.3));
});

test("两步流程任务只要求正文，单步要求 JSON",()=>{
  const b=longBook(2);
  assert.match(writingTask(b,2,"","续写",[],undefined,[],{output:"prose"}).user,/只输出正文本身/);
  assert.match(writingTask(b,2,"","续写",[],undefined,[],{output:"json"}).user,/只返回 JSON 对象/);
assert.match(planningFacts(longBook(5),5),/【前情提要[\s\S]*【相关事件/);
});

test("引句修复通过率 ≥ 90%",()=>{
  const body="夜里起了雾。沈青梧提着灯，沿着防波堤走到尽头。\n“你来晚了，”她说，“船已经开走了。”\n小满攥紧那封信：“我不是来坐船的。”\n远处传来汽笛声，像是谁在叹气。";
  const cases:[string,boolean][]=[
    ["沈青梧提着灯，沿着防波堤走到尽头",true],
    ["沈青梧提着灯,沿着防波堤走到尽头",true],
    ["沈青梧 提着灯，沿着 防波堤走到尽头",true],
    ["\"你来晚了，\"她说",true],
    ["「船已经开走了。」",true],
    ["小满攥紧那封信:\"我不是来坐船的。\"",true],
    ["远处传来汽笛声,像是谁在叹气.",true],
    ["小满攥紧了那封信：“我不是来坐船的”",true],
    ["夜里起了大雾",true],
    ["远处传来一阵汽笛声，好像谁在叹气",true],
    ["灯塔的光熄灭了",false],
    ["沈青梧拔出了刀",false]
  ];
  let ok=0;
  for(const [q,should] of cases){
    const hit=locateQuote(body,q);
    if(should?!!hit&&body.includes(hit):!hit)ok++;
  }
  assert.ok(ok/cases.length>=0.9,"通过 "+ok+"/"+cases.length);
});

test("评测样本不改变作品",()=>{
  const b:Book=longBook(5);const before=JSON.stringify(b);
  writingTask(b,5,"","续写",[],undefined,[],{scale:2.2,output:"prose"});
  assert.equal(JSON.stringify(b),before);
});
