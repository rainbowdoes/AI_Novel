import {z} from "zod";

// Plans live beside the book, never among chapter notes or the reader's facts.
const number = z.number().int().min(1).max(1000000);
const text = z.string().max(6000);
const scope = z.number().int().min(1).max(64);
const chapterSchema = z.strictObject({
  chapter:number, arc:text, scene:text, knowledge:text, timeline:text, cost:text, limits:text,
  beats:z.array(z.string().max(1200)).max(64),
  approved:z.number().int().min(0).max(3), from:scope, to:scope
}).superRefine((v,ctx)=>{
  const fail=(message:string)=>ctx.addIssue({code:"custom",message});
  if(v.from>v.to || v.to>Math.max(1,v.beats.length))fail("所选节拍超出本章范围");
  if(v.approved>=1&&!v.arc.trim())fail("请先写下微卷目标");
  if(v.approved>=2&&!v.scene.trim())fail("请先填写场景与站位");
  if(v.approved>=3&&(!v.beats.length||v.beats.some(b=>!b.trim())))fail("请补全节拍或移除空行");
  if(JSON.stringify(v).length>24000)fail("单章规划请控制在 24000 字符以内");
});
const schema=z.strictObject({chapters:z.array(chapterSchema).max(2000)})
  .refine(v=>new Set(v.chapters.map(r=>r.chapter)).size===v.chapters.length,"同一章不能有两份规划")
  .refine(v=>JSON.stringify(v).length<=2000000,"规划总量超过 200 万字符，请导出后分卷");
export type WorkshopData=z.infer<typeof schema>;
export type WorkshopChapter=z.infer<typeof chapterSchema>;

export function validateWorkshop(data:unknown):WorkshopData {
  const parsed=schema.safeParse(data);
  if(!parsed.success){
    const issue=parsed.error.issues[0];
    throw new Error(issue.code==="custom"?issue.message:"规划格式、字段或长度不正确，请检查章号、节拍和审批进度");
  }
  return parsed.data;
}
export function workshopChapter(data:WorkshopData|undefined,chapter:number){
  return data?.chapters.find(v=>v.chapter===chapter);
}
export function blankPlan(chapter:number):WorkshopChapter {
  return {chapter,arc:"",scene:"",knowledge:"",timeline:"",cost:"",limits:"",beats:[],approved:0,from:1,to:1};
}
export function saveWorkshopChapter(data:WorkshopData|undefined,row:WorkshopChapter):WorkshopData{
  const chapters=(data?.chapters||[]).filter(v=>v.chapter!==row.chapter);
  chapters.push(row);
  const out=validateWorkshop({chapters});
  out.chapters.sort((a,b)=>a.chapter-b.chapter);
  return out;
}
export function isPartialPlan(data:WorkshopData|undefined,chapter:number):boolean{
  const v=workshopChapter(data,chapter);
  return !!v&&v.approved===3&&(v.from!==1||v.to!==v.beats.length);
}
export function approvedPlan(data:WorkshopData|undefined,chapter:number):string{
  const p=workshopChapter(data,chapter);
  if(!p||p.approved!==3)return "";
  return [
    "第"+p.chapter+"章经作者确认的创作计划，尚未发生。不得把未写出的计划登记为事实或让角色提前获知。",
    isPartialPlan(data,chapter)
      ?"本次仅写第 "+p.from+"–"+p.to+" 个节拍，全章共 "+p.beats.length+" 个。只输出本批新增正文和新增记忆，不重复已有草稿，不跨入其余节拍，不提前收章，不作为整章提交。"
      :"本次覆盖全章 "+p.beats.length+" 个节拍。",
    "微卷目标 · "+p.arc,
    "场景与站位 · "+p.scene,
    p.knowledge&&"角色信息差 · "+p.knowledge,
    p.timeline&&"时间轴 · "+p.timeline,
    p.cost&&"行动代价 · "+p.cost,
    p.limits&&"禁止项 · "+p.limits,
    "本次节拍",
    ...p.beats.slice(p.from-1,p.to).map((b,i)=>(p.from+i)+". "+b)
  ].filter(Boolean).join("\n");
}

// Changing upstream material retains later work as unapproved drafts.
export function editPlan(plan:WorkshopChapter,patch:Partial<Omit<WorkshopChapter,"chapter"|"approved">>):WorkshopChapter{
  const v={...plan,...patch};
  const changedBeats=JSON.stringify(v.beats)!==JSON.stringify(plan.beats);
  if(v.arc!==plan.arc)v.approved=0;
  else if(v.scene!==plan.scene||v.knowledge!==plan.knowledge||v.timeline!==plan.timeline||v.cost!==plan.cost||v.limits!==plan.limits)
    v.approved=Math.min(v.approved,1);
  else if(changedBeats)v.approved=Math.min(v.approved,2);
  if(changedBeats){
    v.from=1;v.to=Math.max(1,v.beats.length);
  }
  return v;
}

export function beatRanges(length:number){
  const batches=Math.ceil(length/4);
  return Array.from({length:batches},(_,k)=>({
    from:Math.ceil(length*k/batches)+1,
    to:Math.ceil(length*(k+1)/batches)
  }));
}

export const workshopFields=[
  {arc:"微卷目标、关键选择和本章转折"},
  {scene:"场景、初始站位和可见范围",knowledge:"谁知道什么、谁误判了什么",timeline:"事件顺序与时间节点",cost:"行动的代价与后续影响",limits:"禁止发生或揭示的内容"},
  {beats:["第一个节拍的行动、动机和结果","第二个节拍的行动、动机和结果"]}
] as const;
const importSchemas=[
  z.strictObject({arc:text.refine(v=>!!v.trim())}),
  z.strictObject({scene:text.refine(v=>!!v.trim()),knowledge:text,timeline:text,cost:text,limits:text}),
  z.strictObject({beats:z.array(z.string().trim().min(1).max(1200)).min(1).max(64)})
];
export function importStage(row:WorkshopChapter,stage:number,raw:string){
  if(raw.length>40000||!importSchemas[stage])throw new Error("请按本阶段的格式粘贴规划，最多 40000 字符");
  let data:unknown;
  try{data=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,"").replace(/```$/,"").trim())}
  catch{throw new Error("无法识别 JSON，请只粘贴模型返回的对象")}
  const parsed=importSchemas[stage].safeParse(data);
  if(!parsed.success)throw new Error("请按本阶段的模板填写，勿添加审批、解锁或其他字段");
  const edited=editPlan(row,parsed.data);
  return validateWorkshop({chapters:[edited]}).chapters[0];
}

export function checkPlanStep(old:WorkshopChapter|undefined,next:WorkshopChapter,confirmed:boolean){
  let allowed=old?.approved??0;
  if(!old||old.arc!==next.arc)allowed=0;
  else if((["scene","knowledge","timeline","cost","limits"] as const).some(k=>old[k]!==next[k]))allowed=Math.min(allowed,1);
  else if(JSON.stringify(old.beats)!==JSON.stringify(next.beats))allowed=Math.min(allowed,2);
  if(next.approved>allowed&&(!confirmed||next.approved!==allowed+1))throw Error("修改后请按阶段逐项审定，不可跳过作者确认");
  if(!confirmed&&next.approved===3&&(old?.from!==next.from||old?.to!==next.to))throw Error("切换已批准节拍范围需作者确认");
}
