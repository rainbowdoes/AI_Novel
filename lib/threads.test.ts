import {test} from "node:test";
import assert from "node:assert/strict";
import {demo} from "./story";
import {threads,upcoming,validateGoals} from "./threads";
import {writingTask,sampleTexts} from "./director";
test("伏笔安排只在本线埋设后提醒，到期后继续保留，兑现即结束",()=>{
 const b=demo();
 b.threadGoals=[{key:"退信",origin:"fog0",from:2,to:2,priority:true}];
 validateGoals(b);
 assert.equal(upcoming(b,0).length,0);
 assert.equal(upcoming(b,1).length,1);
 assert.equal(upcoming(b,2).length,0);
 assert.match(writingTask(b,1,"","改写",[]).prompt,/作者的伏笔安排/);
 assert.doesNotMatch(writingTask(b,2,"","改写",[]).prompt,/作者的伏笔安排/);
 b.ids.splice(1,1);
 assert.equal(threads(b)[0].last,1);
 assert.match(writingTask(b,2,"","续写",[]).prompt,/超出预期区间/);
 b.threadGoals[0].origin="fog1";
 assert.throws(()=>validateGoals(b),/埋设/);
});
test("认可样文跳过当前章、后文及待采用章",()=>{
 const b=demo();b.styleRefs=b.ids.slice();
 assert.equal(sampleTexts(b,0).length,0);
 assert.equal(sampleTexts(b,1).length,1);
 b.pending=true;
 assert.equal(sampleTexts(b,3).length,2);
 b.ids=b.ids.slice(0,1);b.pending=false;
 assert.equal(sampleTexts(b,1).length,1);
});
