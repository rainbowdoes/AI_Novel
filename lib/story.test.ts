import test from "node:test";
import assert from "node:assert/strict";
import {demo,bookBase,add,adopt,brief,setLine,validate,notesFor,parseAnswer,nth} from "./story";
import {readBackup} from "./transfer";
const chapter={title:"雨",body:"雨从山顶落下。",notes:[{kind:"事件",key:"雨天",value:"山顶有雨",quote:"雨从山顶落下。"}]};
test("示例证据和视角截止",()=>{
 const d=demo();validate(d);
 assert.equal(notesFor(d,d.ids.slice(0,1)).length,4);

 assert.ok(!brief(d,0,"","改写").includes(d.chapters.fog2.body.slice(-42)));
});
test("续写确认上一章，试写不入主线，采用可恢复",()=>{
 const b=bookBase("山雨");add(b,chapter);assert.equal(b.pending,true);
 add(b,{...chapter,title:"入夜"});const prev=b.ids.slice();assert.equal(prev.length,2);
 add(b,{title:"新",body:"钟响。",notes:[]},0,true);
 assert.deepEqual(b.ids,prev);assert.equal(b.archives.length,0);assert.ok(!brief(b,2,"","续写").includes("钟响。"));
 adopt(b,0);assert.equal(b.ids.length,1);assert.equal(b.pending,false);assert.equal(notesFor(b,b.ids).length,0);
 setLine(b,b.archives[0],1);assert.deepEqual(b.ids,prev);assert.equal(b.pending,true);validate(b)
});
test("并发后的过期试稿不覆盖主线",()=>{
 const b=demo();add(b,chapter,1,true);add(b,chapter);
 assert.throws(()=>adopt(b,0),/主线已改变/)
});
test("引文与伏笔阶段校验",()=>{
 assert.throws(()=>add(bookBase("山雨"),{...chapter,body:"雨停了。"}),/原文引句/);
 assert.throws(()=>add(bookBase("山雨"),{...chapter,notes:[{...chapter.notes[0],kind:"伏笔",stage:"兑现"}]}),/先埋设/)
});
test("单次、本线与全书指令隔离",()=>{
 const b=demo();b.orders.push({note:"只在第四章",anchor:"fog2",scope:"下一章"},{note:"沿用本线",anchor:"fog1",scope:"本线"},{note:"全部适用",anchor:"",scope:"全书"});
 assert.match(brief(b,3,"","续写"),/只在第四章/);assert.doesNotMatch(brief(b,1,"","改写"),/沿用本线|只在第四章/);assert.match(brief(b,1,"","改写"),/全部适用/);
});
test("栖页副本、文本及写作结果导入",()=>{
 const b=demo(),clone=readBackup(JSON.stringify({format:"qiye/1",book:b}),"a.json")[0];
 assert.notEqual(b.id,clone.id);assert.deepEqual(clone.chapters,b.chapters);
 const t=readBackup("第一章 春\n风。\n第二章 秋\n雨。","四季.txt")[0];assert.equal(t.ids.length,2);assert.equal(t.chapters[t.ids[1]].title,"秋");
 assert.equal(parseAnswer("第十二章 天亮了\n太阳出来了。").title,"天亮了");
 assert.equal(nth(128),"第一百二十八章");
})
