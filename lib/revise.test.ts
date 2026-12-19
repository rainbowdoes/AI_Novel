import test from "node:test";
import assert from "node:assert/strict";
import {changedMiddle,compare,render,repairQuote,reviseDraft,revisionPrompt,selection,spans,styleStats,type Target} from "./revise";
import type {Chapter} from "./story";

const chapter:Chapter={
 title:"漫长的雨季",
 body:"　雨停了。\r\n\r\n　雨停了。\r\n风也停了。  ",
 notes:[{kind:"状态",key:"风",value:"风停",quote:"风也停了。"}]
};
const whole:Target={body:chapter.body,parts:spans(chapter.body),label:"全章"};
const revised="雨停了。\n雨停了。她仍没回来。\n风停了。";

test("选段按文字偏移定位，中文全角缩进、空行、CRLF 和重复句不受影响",()=>{
 const normalized=chapter.body.replace(/\r\n/g,"\n");
 const begin=normalized.lastIndexOf("停了。",normalized.indexOf("风"));
 const parts=selection(chapter.body,begin,begin+2);
 assert.deepEqual(parts.map(s=>s.text),["停了"]);
 const proposed=compare({...whole,parts},"落了半夜","");
 const result=render(chapter.body,proposed.map(c=>({...c,accepted:true})));
 assert.equal(result,"　雨停了。\r\n\r\n　雨落了半夜。\r\n风也停了。  ");
 assert.deepEqual(selection(chapter.body,0,normalized.length),whole.parts);
 assert.equal(selection(chapter.body,0,0).length,0);
});

test("同段保留原句及其出现次数，拒绝跨段挪动、缺段与多余解释",()=>{
 assert.throws(()=>compare(whole,"风也停了。\n雨停了。\n风停了。","风也停了。"),/缺少保留句/);
 assert.throws(()=>compare(whole,revised,"正午"),/保留句应来自/);
 assert.throws(()=>compare(whole,"雨停了。",""),/需要 3 段/);
 assert.throws(()=>compare(whole,"以下是润色后的内容。\n"+revised,""),/需要 3 段/);
 assert.equal(compare(whole,"```txt\n"+revised+"\n```","雨停了。").length,3);
 const body="滴答，滴答。";
 assert.throws(()=>compare({body,parts:spans(body),label:"全章"},"滴答。","滴答"),/缺少保留句/);
});

test("按段采纳、逆序撤回不影响其余字段，遇到用户新改动禁止覆盖",()=>{
 const initial=compare(whole,revised,"");
 const all=initial.map(c=>({...c,accepted:true})),last=initial.map((c,i)=>({...c,accepted:i===2}));
 const d=reviseDraft(chapter,chapter.body,initial,all);
 assert.equal(d.body,"　雨停了。\r\n\r\n　雨停了。她仍没回来。\r\n风停了。  ");
 assert.deepEqual(d.notes,chapter.notes);
 const next=reviseDraft({...d,title:"重逢"},chapter.body,all,last);
 assert.equal(next.body,"　雨停了。\r\n\r\n　雨停了。\r\n风停了。  ");
 assert.equal(next.title,"重逢");
 assert.equal(reviseDraft(next,chapter.body,last,initial).body,chapter.body);
 assert.throws(()=>reviseDraft({...chapter,body:"用户有新的修改"},chapter.body,initial,last),/正文已修改/);
 assert.throws(()=>repairQuote(d,0,"并非原文"),/逐字摘录/);
 const repaired=repairQuote(d,0," 风停了。");
 assert.equal(repaired.notes[0].quote,"风停了。");
 assert.equal(chapter.notes[0].quote,"风也停了。");
});

test("修稿任务只取必要文段与邻近片段，无计划或他章数据",()=>{
 const profile={voice:"第一人称",style:"清爽",rules:"不超出人物视角",extra:"隐藏计划"};
 const body="不可泄露甲"+"风".repeat(410)+"\n回来了。\n"+"雨".repeat(410)+"不可泄露乙";
 const target={body,parts:spans(body).slice(1,2),label:"中间段"};
 const prompt=revisionPrompt(profile,target,"保持简短","回来了。");
 assert.match(prompt,/回来了。/);assert.match(prompt,/保持简短/);
 assert.doesNotMatch(prompt,/不可泄露|隐藏计划/);
});

test("文风统计只比较传入的历史章节，支持空白输入和中文引号",()=>{
 assert.deepEqual(styleStats(" ",[]),{chars:0,mean:0,dialogue:0,repeated:[]});
 const result=styleStats("「你还记得那场暴雨吗？」\n“当然。”",["你还记得那场暴雨吗？"]);
 assert.deepEqual(result.repeated,["你还记得那场暴雨吗"]);
 assert.ok(result.dialogue>0);
});

test("标出片段中间的修改并保留完整 Unicode 字符",()=>{
 assert.deepEqual(changedMiddle("下雨了。","下大雨了。"),{head:"下",removed:"",inserted:"大",tail:"雨了。"});
 assert.deepEqual(changedMiddle("🕢开门","🕠开门"),{head:"",removed:"🕢",inserted:"🕠",tail:"开门"});
});
