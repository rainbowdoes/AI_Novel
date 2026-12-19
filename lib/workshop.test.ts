import test from "node:test";
import assert from "node:assert/strict";
import {approvedPlan,beatRanges,blankPlan,editPlan,importStage,isPartialPlan,saveWorkshopChapter,validateWorkshop,workshopChapter} from "./workshop";
const item={...blankPlan(2),arc:"守信",scene:"邮局",knowledge:"店主误判",timeline:"T+2",cost:"丢钥匙",limits:"不说地名",beats:["开门","出示凭证","退信","吃饭"],approved:3,from:2,to:3};

test("仅带入目标章节、已确认的创作材料与选定节拍",()=>{
  const data=saveWorkshopChapter({chapters:[{...item,chapter:3,arc:"后台秘密"}]},item);
  const plan=approvedPlan(data,2);
  assert.match(plan,/出示凭证/);assert.match(plan,/退信/);
  assert.doesNotMatch(plan,/开门|吃饭|后台秘密/);
  assert.equal(approvedPlan(data,1),"");
  assert.equal(approvedPlan(undefined,1),"");
  assert.equal(isPartialPlan(data,2),true);
  assert.equal(isPartialPlan(saveWorkshopChapter(data,{...item,from:1,to:4}),2),false);
  for(const approved of [0,1,2])assert.equal(approvedPlan({chapters:[{...item,approved}]},2),"");
  assert.equal(data.chapters.length,2);
  assert.equal(workshopChapter(data,3)?.arc,"后台秘密");
});

test("调整上游步骤撤回后续确认，保留原内容和其他章节",()=>{
  const arc=editPlan(item,{arc:"换目标"}), scene=editPlan(item,{cost:"不可逆"}), beats=editPlan(item,{beats:["重排"]});
  assert.deepEqual(arc.beats,item.beats);
  assert.deepEqual([arc.approved,scene.approved,beats.approved],[0,1,2]);
  assert.deepEqual([beats.from,beats.to],[1,1]);
  assert.equal(editPlan(item,{to:4}).approved,3);
  assert.deepEqual(editPlan(item,{beats:[...item.beats]}),item);
  assert.equal(importStage(item,0,'{"arc":"重写"}').approved,0);
  assert.equal(importStage(item,2,'```json\n{"beats":["新计划"]}\n```').approved,2);
  assert.throws(()=>importStage(item,2,'{"beats":["越权"],"approved":3}'));
  assert.throws(()=>importStage(item,0,"正文"));
});

test("拒绝空审批、越界、重号、额外字段和超长内容",()=>{
  for(const row of [{...item,arc:""},{...item,scene:" "},{...item,from:3,to:2},{...item,to:5},{...item,approved:4},
    {...item,chapter:0},{...item,beats:["","",""]},{...item,arc:"字".repeat(6001)},{...item,body:"混入正文"}]){
      assert.throws(()=>validateWorkshop({chapters:[row]}));
    }
  assert.throws(()=>validateWorkshop({chapters:[item,item]}));
  assert.throws(()=>validateWorkshop({chapters:[item],locked:false}));
  assert.deepEqual(validateWorkshop({chapters:[blankPlan(1)]}),{chapters:[blankPlan(1)]});
});

test("8 到 12 拍分成连续无重叠的 3–4 拍批次",()=>{
  for(let n=8;n<=12;n++){
    const ranges=beatRanges(n);
    assert.ok(ranges.every(r=>r.to-r.from>=2&&r.to-r.from<=3));
    assert.deepEqual(ranges.flatMap(r=>Array.from({length:r.to-r.from+1},(_,i)=>r.from+i)),Array.from({length:n},(_,i)=>i+1));
  }
});
