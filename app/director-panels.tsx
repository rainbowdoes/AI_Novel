"use client";
import {useEffect,useState,useMemo,type RefObject} from "react";
import {BookmarkCheck,BookMarked,Files,Focus,ScanText,Sparkles,Check,ChevronRight,ClipboardList,Eye} from "lucide-react";
import {nth,type Book,type Chapter} from "../lib/story";
import {threads,type Thread,type Goal} from "../lib/threads";
import {draftAudit,parseAudit,type AuditReport} from "../lib/director";
import type {Lore} from "../db/lore";
import type {WritingContext} from "../lib/context";
import "./director.css";

type Materials={entries:Lore[];rev:number;pending:number[];id:string;error?:string};
export function useMaterials(b:Book,show:boolean,tick:number){
 const [state,set]=useState<Materials|null>(null);
 useEffect(()=>{
  set(null);
  if(!show||!b.rev)return;
  const ac=new AbortController();
  void (async()=>{
   try{
    const r=await fetch("/api/director?"+new URLSearchParams({id:b.id,rev:String(b.rev)}),{signal:ac.signal,cache:"no-store"});
    const v=await r.json() as Materials;
    if(!r.ok)throw Error(v.error||"请同步后再试");
    if(!ac.signal.aborted)set({...v,id:b.id});
   }catch(e){if(!ac.signal.aborted)set({entries:[],pending:[],rev:b.rev,id:b.id,error:e instanceof Error?e.message:"读取失败"})}
  })();
  return ()=>ac.abort()
 },[b.id,b.rev,show,tick]);
 if(!b.rev)return {entries:[],pending:[],rev:0,id:b.id} as Materials;
 return state?.id===b.id&&state.rev===b.rev?state:null;
}

export function Sources({task}:{task:WritingContext}){
 return <details className="dr-sources">
  <summary><span><Files/>本次取材</span><small>{task.prompt.length.toLocaleString("zh-CN")} 字符{task.tokens?" · 约 "+task.tokens.toLocaleString("zh-CN")+" tokens":""} · 展开核对</small></summary>
  {task.sources.map((x,i)=><div className="dr-source" key={i}>{x}</div>)}
  {task.warnings.map(x=><p key={x} className="dr-warning">{x}</p>)}
  <details><summary>查看完整写作任务</summary><textarea readOnly rows={10} value={task.prompt}/></details>
 </details>
}
type Saved={kind:string;prompt:string;result:string;report:AuditReport|null};
/** Select a quoted sentence in the editor so the author can see it and hand it to 选段修稿. */
function locate(editor:RefObject<HTMLTextAreaElement|null>|undefined,quote:string){
 const el=editor?.current;if(!el||!quote)return false;
 const i=el.value.indexOf(quote);if(i<0)return false;
 el.focus();el.setSelectionRange(i,i+quote.length);
 const line=el.value.slice(0,i).split("\n").length;
 el.scrollTop=Math.max(0,(line-3)*(parseFloat(getComputedStyle(el).lineHeight)||28));
 return true;
}
export function AuditPanel({book,at,draft,task,busy,onCopy,onAI,editor,onRevise,store}:{book:Book;at:number;draft:Chapter;task:WritingContext;busy:boolean;onCopy:(s:string)=>void;
 onAI?:(p:string)=>Promise<string>;editor?:RefObject<HTMLTextAreaElement|null>;onRevise?:(instruction:string)=>void;store?:string}){
 const [kind,choose]=useState("逻辑审稿"),[report,keep]=useState<Saved|null>(()=>{
  try{return store?JSON.parse(sessionStorage.getItem(store)||"null"):null}catch{return null}
 });
 const [running,wait]=useState(false);
 function view(v:Saved){keep(v);if(store)try{sessionStorage.setItem(store,JSON.stringify(v))}catch{/* report stays in memory */}}
 const text=()=>draftAudit(book,at,draft,kind,task.prompt);
 async function call(){
  if(!onAI||busy)return;
  const prompt=text();wait(true);
  try{const result=await onAI(prompt);view({kind,prompt,result,report:parseAudit(result,draft.body)})}
  catch(e){view({kind,prompt,result:e instanceof Error?e.message:"未取得审稿意见",report:null})}
  finally{wait(false)}
 }
 const issues=report?.report?.issues.map(x=>({...x,found:!!x.quote&&draft.body.includes(x.quote)}))??[];
 return <details className="dr-audit"><summary>独立审稿{issues.length?" · "+issues.length+" 条意见":""}</summary>
  <div className="choice">{["逻辑审稿","文学审稿","读者盲审"].map(x=><button className={x===kind?"pick":""} key={x} disabled={busy} onClick={()=>choose(x)}>{x}</button>)}</div>
  <p className="hint">{kind==="读者盲审"?"仅发送章名和本章正文。复制后请交给没有读过设定的新对话。":kind==="逻辑审稿"?"结合本次取材，核对信息差、人物动机、时序、资源与伏笔。":"结合认可样文，检查节奏、对话和重复表达。"}</p>
  <div className="row wrap"><button className="plain" disabled={!draft.body.trim()||busy} onClick={()=>onCopy(text())}><ClipboardList/>复制审稿任务</button>{onAI&&<button className="primary" disabled={busy||!draft.body.trim()} onClick={()=>void call()}><Sparkles/>{running?"审稿中…":"单独请求 AI 审稿"}</button>}</div>
  {report&&<div className="dr-report"><b>{report.kind}</b>{(report.kind!==kind||report.prompt!==text())&&<small> · 上次请求，当前材料或审稿方式有变化</small>}
   {report.report?<>
    {report.report.summary&&<p>{report.report.summary}</p>}
    {!issues.length&&<p className="hint">审稿未提出具体问题。</p>}
    {issues.map((x,i)=><div key={i} className={"dr-issue"+(x.severity.includes("确定")?" severe":x.severity.includes("偏好")?" taste":"")}>
     <div className="row spread wrap"><span className="tag">{x.severity}</span>
      <span className="row">{x.found&&<button className="link" onClick={()=>locate(editor,x.quote)}>定位原文</button>}
      {onRevise&&x.found&&x.fix&&<button className="link" disabled={busy} onClick={()=>{locate(editor,x.quote);onRevise(x.fix)}}>按此修订</button>}</span></div>
     {x.quote&&<blockquote>「{x.quote}」{!x.found&&<small>（正文中未找到，可能已修改）</small>}</blockquote>}
     <p>{x.reason}</p>{x.fix&&<p className="hint">建议：{x.fix}</p>}
    </div>)}
   </>:<p>{report.result}</p>}
  </div>}
 </details>
}

function Hook({t,n,busy,save}:{t:Thread;n:number;busy:boolean;save:(goal?:Goal)=>Promise<boolean>}){
 const {goal,note}=t;
 const [a,start]=useState(String(goal?.from??n)),[z,end]=useState(String(goal?.to??n+3)),[priority,set]=useState(goal?.priority??false);
 const valid=Number.isInteger(+a)&&Number.isInteger(+z)&&+a>=t.first&&+z>=+a&&+z<=1000000;
 const closed=note.stage==="兑现";
 return <details className="dr-thread">
  <summary><b>{note.key}</b><span>{note.stage} · 第 {t.last} 章</span>
   {goal&&!closed&&<em>{goal.priority?"重点 · ":""}{n>goal.to?"已超期":n>=goal.from?"本章可推进":"第 "+goal.from+"–"+goal.to+" 章"}</em>}<ChevronRight/></summary>
  <p>{note.value}</p><blockquote>「{note.quote}」</blockquote>
  <small>埋设于第 {t.first} 章，最近一次记录在第 {t.last} 章</small>
  {!closed&&<><div className="row wrap dr-window">预计第 <input aria-label="起始章" type="number" min={t.first} value={a} onChange={e=>start(e.target.value)}/> 至 <input aria-label="截止章" type="number" min={+a} value={z} onChange={e=>end(e.target.value)}/> 章
    <label><input type="checkbox" checked={priority} onChange={e=>set(e.target.checked)}/> 重点</label></div>
   <div className="row wrap"><button className="plain" disabled={busy||!valid} onClick={()=>void save({origin:t.origin,key:note.key,from:+a,to:+z,priority})}><Check/>保存提醒</button>{goal&&<button className="link" disabled={busy} onClick={()=>void save()}>取消提醒</button>}</div></>}
 </details>
}
export type Annotations=Partial<Pick<Book,"styleRefs"|"workshop"|"threadGoals"|"summaries">>;
export function Arcs({b,onSave,busy}:{b:Book;onSave:(p:Annotations)=>Promise<boolean>;busy:boolean}){
 const [q,filter]=useState(""),[who,pick]=useState("");
 const ids=b.ids.slice(0,b.ids.length-Number(b.pending));
 const n=ids.length+1;
 const hooks=useMemo(()=>threads(b),[b]);
 const knowledge=useMemo(()=>ids.flatMap((id,i)=>b.chapters[id].notes.filter(x=>x.kind==="认知").map(x=>({...x,no:i+1}))).reverse(),[b]);
 const people=[...new Set(knowledge.map(x=>x.who||""))];
 const refs=b.styleRefs||[];
 return <div className="dr-arcs">
  <section className="card"><h3><Focus/>伏笔安排 <small>{hooks.filter(x=>x.note.stage!=="兑现").length} 条未兑现</small></h3>
   <p className="hint">依据定稿更新。到期后会在相关章节的写作任务里提醒，是否推进由你决定。</p>
   {hooks.length>0&&<input placeholder="查找伏笔或线索" value={q} onChange={e=>filter(e.target.value)}/>}
   {hooks.filter(t=>(t.note.key+t.note.value).includes(q.trim())).map(t=><Hook key={JSON.stringify([t.origin,t.note.key,t.goal])} t={t} n={n} busy={busy} save={goal=>{
    const kept=(b.threadGoals??[]).filter(x=>x.origin!==t.origin||x.key!==t.note.key);
    return onSave({threadGoals:goal?[...kept,goal]:kept})
   }}/>)}
   {!hooks.length&&<p className="hint">定稿中标为「埋设」的线索会出现在这里。</p>}
  </section>
  <section className="card"><h3><Eye/>人物认知 <small>截至第 {n-1} 章</small></h3>
   <p className="hint">切换人物查看各自的认知记录。没有证据的部分保持未知。</p>
   <div className="filters">{people.map(p=><button key={p} className={(who||people[0])===p?"pick":""} onClick={()=>pick(p)}>{p}</button>)}</div>
   {knowledge.filter(x=>x.who===(who||people[0])).map((x,i)=><details key={i}><summary>{nth(x.no)} · {x.key}　{x.value}</summary><blockquote>「{x.quote}」</blockquote></details>)}
   {!people.length&&<small>暂无带知情人的定稿记录。</small>}
  </section>
  <section className="card"><h3><BookMarked/>认可样文</h3>
   <p className="hint">选取喜欢的定稿。执笔和文学审稿仅参考目标章之前最近三篇的开头，不采用后文与其他版本。</p>
   {ids.map((id,i)=><button key={id} disabled={busy} className={"dr-sample"+(refs.includes(id)?" selected":"")} aria-pressed={refs.includes(id)} onClick={()=>void onSave({styleRefs:refs.includes(id)?refs.filter(k=>k!==id):[...refs,id]})}>
    <span>{nth(i+1)}　{b.chapters[id].title}</span>{refs.includes(id)?<BookmarkCheck/>:<small>选为样文</small>}</button>)}
   {!ids.length&&<small>首章定稿后即可添加。</small>}
  </section>
 </div>
}
