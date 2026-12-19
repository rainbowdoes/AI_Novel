import {buildContext} from "./context";
import {looseJson,repairNotes,repairReport,stripWrapper} from "./parse";
import sample from "./sample.json";

export const categories=["事件","人物","关系","认知","状态","伏笔","设定","计划"] as const;
export const stages=["埋设","推进","延后","部分兑现","兑现"];
export type Note={kind:string,key:string,value:string,quote:string,who?:string,stage?:string};
export type Chapter={title:string,body:string,notes:Note[]};
export type Line={ids:string[],pending:boolean};
export type Variant=Line & {name:string,base:string[],start:number};
export type Book=Line & {
 workshop?:import("./workshop").WorkshopData,styleRefs?:string[],threadGoals?:import("./threads").Goal[],
 /** Chapter id → short recap used for long-range context. Derived aid, never treated as evidence. */
 summaries?:Record<string,string>,
 id:string, rev:number,loreRev?:number,locked?:boolean,title:string, genre:string,idea:string,style:string,rules:string,voice:string,length:string,
 chapters:Record<string,Chapter>,trials:Variant[],archives:Line[],marks:string[],pos:string,read:number,
 orders:{note:string,anchor:string,scope:string}[],extra:Note[],done:boolean
};
export type Card={id:string,rev:number,loreRev?:number,locked?:boolean,title:string,genre:string,total:number,updated:number};
export const uid=()=>crypto.randomUUID();
export function bookBase(title:string,id=uid() as string):Book{
 return {title,id,rev:0,genre:"",idea:"",style:"",rules:"",voice:"",length:"",ids:[],chapters:{},pos:"",read:0,pending:false,archives:[],trials:[],marks:[],orders:[],extra:[],done:false}
}
export function demo(){
 const b=bookBase("雾港来信","demo");
 b.genre="悬疑奇幻";b.idea=sample.blurb;b.voice="第一人称";b.style="海边小镇的日常语气。平静地讲怪事，细节里带一点幽默。";
 b.length="约 1000 字";
 sample.chapters.forEach((s,i)=>{
  const id="fog"+i;b.ids.push(id);
  const notes:Note[]=[{kind:"事件",key:s.title,value:s.summary,quote:s.quote}];
  if(!i)notes.push({kind:"人物",key:"叶小满",value:"接手雾港邮局，师父把抽屉钥匙交给了她。",quote:"小叶，往后你就是局长了。"},
  {kind:"认知",who:"叶小满",key:"挂号信",value:"从糊信封的米粒认出父亲的习惯。",quote:"我爸糊信封喜欢用剩饭。"},
  {kind:"伏笔",key:"退信",value:"前六年师父为何总把信退回去？",quote:s.quote,stage:"埋设"});
  if(i===1)notes.push({kind:"伏笔",key:"退信",value:"师父当年怕秀兰触景伤情，一直瞒下这封信。",quote:"我敢告诉你吗？",stage:"兑现"});
  b.chapters[id]={title:s.title,body:s.body,notes}
 })
 b.pos=b.ids[0];b.read=1;
 return b;
}
export const size=(str:string)=>str.replace(/\s+/g,"").length;
export function num(n:number):string{
 const d="零一二三四五六七八九";
 if(n<10)return d[n];
 if(n<100)return (n>=20?d[Math.floor(n/10)]:"")+"十"+(n%10?d[n%10]:"");
 if(n<1000)return d[Math.floor(n/100)]+"百"+(n%100===0?"":(n%100<10?"零":n%100<20?"一":"")+num(n%100));
 return String(n);
}
export const nth=(n:number)=>"第"+num(n)+"章";
export function check(ok:unknown,msg:string):asserts ok{if(!ok)throw new Error(msg)}
export function notesFor(b:Book,ids:string[]){
 return ids.flatMap((id,i)=>b.chapters[id].notes.map((m,j)=>({...m,id,i,j})));
}
export function validateNotes(ch:Chapter){
 check(ch.title?.trim()&&ch.body?.trim(),"请填写章名和正文");
 check(Array.isArray(ch.notes),"请检查记忆格式");
 for(const m of ch.notes){
  check(categories.some(k=>k===m.kind)&&m.key?.trim()&&m.value?.trim(),"记忆需提供类别、名称和内容");
  check(m.quote?.trim()&&ch.body.includes(m.quote),"请核对原文引句 · "+m.key);
  if(m.kind==="认知")check(m.who?.trim(),"认知需注明知情人");
  if(m.kind==="伏笔")check(stages.includes(m.stage||""),"请注明伏笔进度");
 }
}
export function validate(b:Book){
 check(/^[a-zA-Z0-9_-]{1,80}$/.test(b.id)&&Number.isSafeInteger(b.rev)&&b.rev>=0,"书籍版本无效");
 for(const k of ["title","genre","idea","style","rules","voice","length","pos"] as const)check(typeof b[k]==="string","作品资料不完整");
 check(b.title.trim()&&b.title.length<=100,"书名需为 1～100 字");
 for(const a of [b.ids,b.marks,b.trials,b.archives,b.orders,b.extra])check(Array.isArray(a),"档案格式不完整");
 check(Number.isInteger(b.read)&&b.read>=0&&b.read<=b.ids.length&&(!b.pos||b.ids.includes(b.pos)),"阅读位置无效");
 for(const v of Object.values(b.chapters))validateNotes(v);
 for(const n of b.extra)check(n.key?.trim()&&n.value?.trim()&&categories.some(k=>k===n.kind),"请核对设定");
 for(const o of b.orders)check(typeof o.note==="string"&&typeof o.scope==="string","指令无效");
 for(const row of [b,...b.trials,...b.archives]){
  check(new Set(row.ids).size===row.ids.length&&row.ids.every(k=>Object.hasOwn(b.chapters,k)),"缺少章节或章节重复");
  const hints=new Map<string,string>();
  for(const m of notesFor(b,row.ids))if(m.kind==="伏笔"){
   const prev=hints.get(m.key);
   check((prev?m.stage!=="埋设"&&prev!=="兑现":m.stage==="埋设"),"伏笔「"+m.key+"」需先埋设，兑现后请使用新名称");
   hints.set(m.key,m.stage!);
  }
 }
 for(const t of b.trials)check(typeof t.name==="string"&&Array.isArray(t.base)&&t.start>=0&&t.start<t.ids.length,"试稿格式不完整");
 if(b.summaries!==undefined){
  check(b.summaries&&typeof b.summaries==="object"&&!Array.isArray(b.summaries),"章摘要格式不完整");
  for(const [k,v] of Object.entries(b.summaries))check(Object.hasOwn(b.chapters,k)&&typeof v==="string"&&v.length<=1200,"章摘要无效或过长");
 }
}
export function line(b:Book):Line{return {ids:[...b.ids],pending:b.pending}}
export function setLine(b:Book,next:Line,index:number){
 b.archives.unshift(line(b));b.ids=next.ids.slice();b.pending=next.pending;b.done=false;
 b.pos=b.ids[index]||b.ids.at(-1)||""; b.read=b.pos?b.ids.indexOf(b.pos)+1:0;
}
export function add(b:Book,c:Chapter,at=b.ids.length,asTrial=false,name=""){
 validateNotes(c);check(at>=0&&at<=b.ids.length,"请检查起始章节");
 const id=uid();b.chapters[id]=c;
 if(asTrial){
  b.trials.unshift({start:at,name:name||c.title,base:b.ids.slice(),ids:[...b.ids.slice(0,at),id],pending:false});
 }else{
  check(!b.done&&at===b.ids.length,"请沿主线末尾续写，改写请使用试稿");
  b.ids.push(id);b.pending=true;b.pos=id;b.read=b.ids.length;
 }
 validate(b);return id;
}
export function adopt(b:Book,n:number){
 const t=b.trials[n];
 check(t&&t.base.join("/")===b.ids.join("/"),"主线已改变。可复制试稿，在最新主线上重新核对。");
 setLine(b,{ids:t.ids,pending:false},t.start);b.trials.splice(n,1);validate(b)
}
export function brief(b:Book,at:number,instruction:string,mode:string){
 return buildContext(b,at,instruction,mode).prompt;
}
export type Answer=Chapter & {summary?:string};
const cleanTitle=(t:string)=>t.trim().replace(/^#+\s*/,"").replace(/^章名[：:]\s*/,"").replace(/^第[零一二三四五六七八九十百千\d]+章[\s：:·]*/,"").replace(/^[《「【]\s*(.*?)\s*[》」】]$/,"$1").trim();
export function parseAnswer(raw:string):Answer{
 const str=stripWrapper(raw);
 if(/^\s*\{/.test(str)||/"body"\s*:/.test(str)){
  const v=looseJson(str);
  check(v&&typeof v.title==="string"&&typeof v.body==="string"&&Array.isArray(v.notes??[]),"请核对返回的章名、正文与记忆");
  return {title:cleanTitle(v.title as string),body:(v.body as string).trim(),notes:(v.notes as Note[])||[],...(typeof v.summary==="string"&&v.summary.trim()?{summary:v.summary.trim().slice(0,1200)}:{})};
 }
 const [title,...body]=str.split("\n");
 return {title:cleanTitle(title),body:body.join("\n").trim(),notes:[]}
}
/** Two-step flow: prose output (first line is the title unless this is an appended batch). */
export function proseChapter(raw:string,partial=false):Chapter{
 const str=stripWrapper(raw).replace(/^\s+/,"");
 if(partial)return {title:"",body:str.trim(),notes:[]};
 const [title,...body]=str.split("\n");
 return {title:cleanTitle(title).slice(0,80),body:body.join("\n").trim(),notes:[]};
}
/** Parse and repair: quotes are re-anchored or dropped so the chapter can still be imported. */
export function readAnswer(raw:string){
 const answer=parseAnswer(raw);
 const repair=repairNotes(answer.body,answer.notes);
 return {chapter:{...answer,notes:repair.notes} as Answer,report:repairReport(repair),repair};
}
