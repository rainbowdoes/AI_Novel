import {test} from "node:test";
import assert from "node:assert/strict";
import {stripWrapper,looseJson,locateQuote,repairNotes,repairReport} from "./parse";
import {parseAnswer,readAnswer,proseChapter} from "./story";
import {parseExtraction,parseAudit} from "./director";

const body="雾港的清晨，邮差小满推开锈蚀的铁门。\n“这封信，三十年前就该到了。”老人说。\n她把信塞进口袋，转身走进雨里。";

test("去掉推理标签、代码围栏和前后说明",()=>{
  assert.equal(stripWrapper("<think>先想想</think>\n```json\n{\"a\":1}\n```"),"{\"a\":1}");
  assert.equal(stripWrapper("思考很久</think>正文"),"正文");
  assert.deepEqual(looseJson("好的，以下是结果：\n{\"title\":\"雾\",\"body\":\"第一行\n第二行\",\"notes\":[],}\n希望有帮助"),{title:"雾",body:"第一行\n第二行",notes:[]});
  assert.equal(looseJson("完全不是 JSON"),null);
});

test("引句容错：标点、空白与近似句可校正，找不到的剔除",()=>{
  assert.equal(locateQuote(body,"邮差小满推开锈蚀的铁门"),"邮差小满推开锈蚀的铁门");
  assert.equal(locateQuote(body,"\"这封信，三十年前就该到了。\""),"“这封信，三十年前就该到了。”");
  assert.equal(locateQuote(body,"她把信 塞进口袋,转身走进雨里"),"她把信塞进口袋，转身走进雨里");
  assert.ok(locateQuote(body,"她把那封信塞进了口袋，转身走进雨里").includes("塞进口袋"));
  assert.equal(locateQuote(body,"灯塔突然熄灭"),"");
  const r=repairNotes(body,[
    {kind:"事件",key:"开门",value:"小满推门",quote:"邮差小满推开锈蚀的铁门"},
    {kind:"事件",key:"旧信",value:"信迟到三十年",quote:"\"这封信，三十年前就该到了。\""},
    {kind:"认知",key:"信",value:"知道信迟到",quote:"这封信"},
    {kind:"伏笔",key:"灯塔",stage:"埋设",value:"灯塔",quote:"灯塔突然熄灭"},
    {kind:"计划",key:"x",value:"y",quote:"雾港"}
  ]);
  assert.equal(r.notes.length,2);assert.equal(r.fixed,1);assert.equal(r.dropped.length,3);
  assert.match(repairReport(r),/自动校正 1 条引句，舍弃 3 条记忆/);
  assert.equal(repairReport({notes:[],fixed:0,dropped:[]}),"");
});

test("单步 JSON 导入：清理章名、保留摘要、修复引句",()=>{
  const raw="```json\n"+JSON.stringify({title:"第三章：《迟到的信》",body,summary:"小满收到迟到三十年的信。",notes:[{kind:"事件",key:"旧信",value:"收信",quote:"这封信,三十年前就该到了"}]})+"\n```";
  const a=parseAnswer(raw);
  assert.equal(a.title,"迟到的信");assert.equal(a.summary,"小满收到迟到三十年的信。");
  const {chapter,report}=readAnswer(raw);
  assert.equal(chapter.notes[0].quote,"这封信，三十年前就该到了");
  assert.match(report,/自动校正/);
  assert.deepEqual(parseAnswer("雾港\n正文第一段"),{title:"雾港",body:"正文第一段",notes:[]});
});

test("两步流程：正文首行作章名，分批不取章名；抽取结果校正引句",()=>{
  assert.deepEqual(proseChapter("<think>…</think>\n# 迟到的信\n"+body),{title:"迟到的信",body,notes:[]});
  assert.deepEqual(proseChapter("新增一段。",true),{title:"",body:"新增一段。",notes:[]});
  const x=parseExtraction('{"summary":"小满收信。","notes":[{"kind":"事件","key":"收信","value":"收信","quote":"她把信塞进口袋，转身走进雨里"},{"kind":"事件","key":"假","value":"假","quote":"不存在的句子啊"}]}',body);
  assert.equal(x.summary,"小满收信。");assert.equal(x.repair.notes.length,1);assert.match(x.report,/舍弃 1 条/);
  assert.throws(()=>parseExtraction("抱歉我无法完成",body),/无法识别/);
});

test("审稿 JSON：按严重程度排序并标记能否定位",()=>{
  const r=parseAudit(JSON.stringify({summary:"尚可",issues:[
    {quote:"转身走进雨里",severity:"偏好",reason:"收尾平",fix:"加动作"},
    {quote:"灯塔",severity:"确定问题",reason:"前文未见",fix:"删去"}
  ]}),body)!;
  assert.equal(r.summary,"尚可");
  assert.deepEqual(r.issues.map(x=>[x.severity,x.found]),[["确定问题",false],["偏好",true]]);
  assert.equal(parseAudit("这一章写得很好。",body),null);
});
