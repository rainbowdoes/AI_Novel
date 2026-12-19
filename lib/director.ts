import {upcoming} from "./threads";
import type {Book,Chapter} from "./story";
import {check,nth,notesFor,validateNotes} from "./story";
import {approvedPlan,isPartialPlan,workshopChapter} from "./workshop";
import {buildContext} from "./context";
import {auditor,extractor,writer} from "./prompts";
import {looseJson,repairNotes,repairReport,type Repair} from "./parse";
import type {Lore} from "../db/lore";
import type {ReviewChapter} from "./batch-contract";

export type TaskOptions={scale?:number;output?:"json"|"prose"};

export function sampleTexts(b:Book,at:number){
  const previous=b.ids.slice(0,Math.min(at,b.ids.length-Number(b.pending)));
  return previous.filter(id=>b.styleRefs?.includes(id)).slice(-3).map(id=>{
    const ch=b.chapters[id];
    return nth(previous.indexOf(id)+1)+" "+ch.title+"\n"+ch.body.slice(0,700);
  });
}
export function writingTask(b:Book,at:number,instruction:string,mode:string,canon:Lore[],draft?:Chapter,pending:ReviewChapter[]=[],opt:TaskOptions={}){
  const n=at+1, plan=approvedPlan(b.workshop,n),partial=isPartialPlan(b.workshop,n);
  const authorDraft=draft?.body.trim()?draft:undefined;
  const changed=new Set(pending.flatMap(c=>c.notes.filter(m=>m.kind==="伏笔").map(m=>m.key)));
  const goals=upcoming(b,at).filter(x=>!changed.has(x.note.key));
  const reminders=goals.slice(0,8).map(x=>x.note.key+" · "+(x.goal!.priority?"重点 · ":"")+"第 "+x.goal!.from+"–"+x.goal!.to+" 章 · "+(x.goal!.to<n?"已超出预期区间 · ":"")+x.note.value.slice(0,180)).join("\n");
  const json=(opt.output??"json")==="json";
  const delivery=partial?writer.partial+(json?"用同样的 JSON 格式，body 只写新增段落，notes 只列新增段落的引文事实。":""):undefined;
  const result=buildContext(b,at,instruction,mode,{canon,draft:authorDraft,plan,pending,styleSamples:sampleTexts(b,at),scale:opt.scale,output:opt.output,reminders:reminders||undefined,delivery});
  if(goals.length)result.sources.splice(result.sources.length-1,0,"伏笔提醒 · "+goals.length+" 项");
  const row=workshopChapter(b.workshop,n);
  if(row&&!plan)result.warnings.unshift("本章沙盘尚未审定，未提供给执笔模型。");
  if(partial)result.warnings.unshift("当前只写选定节拍。生成结果将追加到草稿，完成后请回沙盘切换至整章。");
  return result;
}
export function collectDraft(before:Chapter,incoming:Chapter,append:boolean):Chapter{
  check(!!incoming?.body?.trim(),"未收到有效正文");
  if(!append)return incoming;
  validateNotes({...incoming,title:before.title||incoming.title});
  if(!before.body.trim())return incoming;
  check(!incoming.body.trim().startsWith(before.body.trim()),"返回了重复的前文，请仅粘贴本批新增内容");
  return {title:before.title||incoming.title,body:before.body.trimEnd()+"\n\n"+incoming.body.trimStart(),notes:[...before.notes,...incoming.notes]};
}

/** Hooks still open before chapter `at` (zero-based cutoff), for the extractor to reuse keys. */
export function openHooks(b:Book,at:number){
  const last=new Map<string,string>();
  for(const m of notesFor(b,b.ids.slice(0,at)))if(m.kind==="伏笔")last.set(m.key,m.stage||"");
  return [...last].filter(([,s])=>s!=="兑现").map(([k])=>k);
}
function knownPeople(b:Book,at:number,canon:Lore[]){
  const names=new Set<string>();
  for(const x of canon)if(x.kind==="角色")names.add(x.name);
  for(const m of notesFor(b,b.ids.slice(0,at)))if(m.kind==="人物")names.add(m.key);
  return [...names].slice(0,40);
}
/** Second step of the two-step flow: extract memory and a recap from finished prose. */
export function extractionTask(b:Book,at:number,d:Chapter,canon:Lore[]=[],segment?:string){
  return {system:extractor.system,user:extractor.task({title:d.title,body:segment??d.body,hooks:openHooks(b,at),people:knownPeople(b,at,canon),partial:!!segment})};
}
export function parseExtraction(raw:string,body:string):{summary:string;repair:Repair;report:string}{
  const v=looseJson(raw);
  check(v&&Array.isArray(v.notes),"记忆抽取结果无法识别，可重新抽取或手动补充");
  const repair=repairNotes(body,v.notes as unknown[]);
  const summary=typeof v.summary==="string"?v.summary.trim().slice(0,1200):"";
  return {summary,repair,report:repairReport(repair)};
}

export type AuditIssue={quote:string;severity:string;reason:string;fix:string;found:boolean};
export type AuditReport={summary:string;issues:AuditIssue[]};
export function draftAudit(b:Book,at:number,d:Chapter,kind:string,material:string){
  const prose=nth(at+1)+" "+d.title+"\n"+d.body;
  const head=auditor.common+"\n"+auditor.output;
  if(kind==="读者盲审")return head+"\n"+auditor.reader+"\n\n"+prose;
  if(kind==="文学审稿")return head+"\n"+auditor.literary+"\n"+b.style+"\n"+sampleTexts(b,at).join("\n")+"\n待审正文\n"+prose;
  return head+"\n"+auditor.logic+"\n"+material+"\n\n待审正文\n"+prose+"\n\n待核引句\n"+JSON.stringify(d.notes)+"\n\n只输出审稿 JSON。";
}
/** Structured review; null when the model ignored the format (show raw text instead). */
export function parseAudit(raw:string,body:string):AuditReport|null{
  const v=looseJson(raw);
  if(!v||!Array.isArray(v.issues))return null;
  const issues=(v.issues as Record<string,unknown>[]).slice(0,20).map(x=>{
    const quote=String(x?.quote??"").trim();
    return {quote,severity:String(x?.severity??"建议"),reason:String(x?.reason??""),fix:String(x?.fix??""),found:!!quote&&body.includes(quote)};
  }).filter(x=>x.reason||x.fix);
  const rank=(s:string)=>s.includes("确定")?0:s.includes("偏好")?2:1;
  issues.sort((a,b)=>rank(a.severity)-rank(b.severity));
  return {summary:String(v.summary??""),issues};
}
