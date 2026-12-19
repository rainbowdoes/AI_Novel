import {test} from "node:test";
import assert from "node:assert/strict";
import {lintDraft,targetWords,bannedWords} from "./lint";

test("篇幅解析",()=>{
  assert.equal(targetWords("约 1800 字"),1800);
  assert.equal(targetWords("2000-3000字"),2500);
  assert.equal(targetWords("3k"),3000);
  assert.equal(targetWords("一万字"),0);
  assert.equal(targetWords("1.2万"),12000);
  assert.equal(targetWords(""),0);
});

test("禁词来自「禁词：」行",()=>{
  assert.deepEqual(bannedWords("禁词：嘴角上扬、倒吸一口凉气\n其他说明","禁用词: 不由得, 竟然"),["嘴角上扬","倒吸一口凉气","不由得","竟然"]);
  assert.deepEqual(bannedWords("没有禁词行"),[]);
});

test("复述前章与禁词阻止，篇幅与段落重复只提示",()=>{
  const old=["门外传来三声很轻的敲门声音。","她把那封泛黄的旧信放回抽屉里。","灯塔的光在雾里慢慢转了一圈。","小满决定明天一早就去码头问问。"].join("");
  const copied=lintDraft({body:old+"新的一句话在这里。",length:"约 1000 字",previous:[old]});
  assert.equal(copied.blocking.length,1);assert.match(copied.blocking[0],/复述前章/);
  assert.ok(copied.warnings.some(x=>/字/.test(x)),"篇幅偏离只作提示");
  const banned=lintDraft({body:"他嘴角上扬，转身离开。",length:"",previous:[],banned:["嘴角上扬"]});
  assert.deepEqual(banned.blocking,["出现禁词：嘴角上扬"]);
  const para="这一段文字足够长，至少二十个字，用来模拟模型复读的情况。";
  const loop=lintDraft({body:para+"\n"+para,length:"",previous:[]});
  assert.equal(loop.blocking.length,0);assert.ok(loop.warnings.some(x=>/重复出现/.test(x)));
  const clean=lintDraft({body:"完全原创的一章正文。",length:"",previous:[old]});
  assert.deepEqual(clean.blocking,[]);
});
