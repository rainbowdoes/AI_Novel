export const s={type:"string"},int0={type:"integer",minimum:0};
const fields={type:"object",additionalProperties:{type:"string"}};
const items={type:"array",maxItems:60,items:{type:"object",properties:{
 key:s,scope:{type:"string",enum:["canon","plan"]},kind:{type:"string",enum:["角色","能力","地点","机构","规则","创作约束","计划"]},
 name:s,aliases:{type:"array",items:s},fields
},required:["key","scope","kind","name","aliases","fields"],additionalProperties:false}};
const props={id:s,requestId:s,rev:int0,loreRev:int0,profile:{type:"object",properties:{title:s,genre:s,idea:s,style:s,voice:s,length:s,rules:s},required:["title","genre","idea","style","voice","length","rules"],additionalProperties:false},entries:items};
const required=["id","requestId","rev","loreRev","entries"];
export const contracts=[
 {name:"qiye_init_book",description:"按用户指定编号原子创建锁定作品和首版设定。rev 与 loreRev 均传 0，requestId 唯一。仅在明确批准后调用，禁止将计划作为事实。",properties:props,required:[...required,"profile"],read:false},
 {name:"qiye_lore_read",description:"按作品 id 精确读设定。scope 默认 canon，plan 仅明确要求时读幕后计划，facts 仅定稿原文事实，status 返回档案和计数。按 key、keys、kind 或 name（含别名）检索，offset 从 0 起，limit 最大 60。",properties:{id:s,scope:{type:"string",enum:["canon","plan","facts","status"]},kind:s,key:s,keys:{type:"array",items:s},name:s,indexOnly:{type:"boolean"},offset:int0,limit:int0},required:["id"],read:true},
 {name:"qiye_lore_commit",description:"仅在用户批准后提交完整条目增量。先取 status，提交最新 rev、loreRev、唯一 requestId，不能写事实。gate 默认保持不变，只有用户明确授权解锁正文时才传 unlock。",properties:{...props,gate:{type:"string",enum:["lock","unlock"]}},required,read:false}
];

