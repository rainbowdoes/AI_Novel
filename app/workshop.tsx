"use client";
import {useRef,useState} from "react";
import {Check, ChevronLeft, ChevronRight, Copy, LockKeyhole, PenLine, Plus, Save, Sparkles, Trash2, ArrowUp, ArrowDown} from "lucide-react";
import {planner} from "../lib/prompts";
import {planningFacts} from "../lib/context";
import type {Lore} from "../db/lore";
import {nth,type Book} from "../lib/story";
import {
  approvedPlan, beatRanges, blankPlan, editPlan, importStage, saveWorkshopChapter,
  validateWorkshop, workshopChapter, workshopFields, type WorkshopChapter, type WorkshopData
} from "../lib/workshop";
import "./workshop.css";

type Props={
  book:Book & {workshop?:WorkshopData};
  onSave:(data:WorkshopData)=>Promise<boolean>;
  onWrite:(chapter:number,instruction:string)=>void;
  onCopy:(value:string)=>void;
  /** Book-level canon (设定) for the facts section of planning tasks. */
  canon?:Lore[];
  /** One-click planning through the configured model; returns the raw JSON text. */
  onAI?:(prompt:string)=>Promise<string>;
};
type Row=WorkshopChapter;
const labels=["微卷","沙盘","节拍","执笔"];
const descriptions=[
  "这几章围绕哪个问题展开？这一章结束时，谁做了决定，局势有何改变？",
  "锁定场景与站位。按故事需要补充人物认知、时间和代价。",
  "每一拍写一个行动及其结果。可调整顺序，再分批执笔。",
  "选择这次要写的节拍。规划只指导创作，正式事实仍以定稿原文为准。"
];
const sandbox=[
  ["scene","场景与站位","地点、出口、遮挡物，各人在哪里、能看到什么？"],
  ["knowledge","角色信息差","各自的目标、已知线索、误判和秘密"],
  ["timeline","时间轴","按事件顺序逐行记录，例如 T+3 秒，敲门声停了。"],
  ["cost","行动代价","伤势、消耗、关系与后续影响"],
  ["limits","禁止项","不能提前揭晓的线索、不可突破的规则"]
] as const;
function planTask(b:Book,row:Row,stage:number,canon:Lore[]=[]) {
  const {chapter,arc,scene,knowledge,timeline,cost,limits,beats}=row;
  const base={arc,...stage>0?{scene,knowledge,timeline,cost,limits}:{},...stage===2?{beats}:{}};
  let facts="";
  try{facts=planningFacts(b,chapter-1,canon)}catch{/* facts are optional */}
  return [
    planner.head(b.title,chapter,labels[stage]),
    facts?planner.facts+"\n"+facts:"若已连接栖页，可只读查询作品 "+b.id+" 的相关基础设定和第 "+chapter+" 章之前的定稿事实。待审内容只能作为临时衔接。不要读取其他幕后计划；资料不足时请标注待确认。",
    planner.data,JSON.stringify({题材:b.genre,简介:b.idea,规则:b.rules,视角:b.voice,本章构想:base}),
    descriptions[stage],stage===2?planner.beats:"",
    planner.output,
    JSON.stringify(workshopFields[stage])
  ].filter(Boolean).join("\n");
}
function getLocal(key:string){
  try{return sessionStorage.getItem(key)}catch{return null}
}
function putLocal(key:string,value:string|null){
  try{if(value===null)sessionStorage.removeItem(key);else sessionStorage.setItem(key,value);return true}catch{return false}
}
function readTemp(key:string,n:number){
  try{
    const raw=JSON.parse(getLocal(key)||"null");
    if(!raw)return null;
    const current=validateWorkshop({chapters:[raw.current]}).chapters[0];
    const base=validateWorkshop({chapters:[raw.base]}).chapters[0];
    return current.chapter===n&&base.chapter===n?{current,base}:null;
  }catch{return null}
}
const eq=(a:Row,b:Row)=>JSON.stringify(a)===JSON.stringify(b);
const usable=(n:number)=>Number.isSafeInteger(n)&&n>=1&&n<=1000000;
export function Workshop(props:Props){
  return <Planner key={props.book.id} {...props}/>;
}
function Planner(props:Props){
  const {book:b}=props;
  const key="qiye-planning-chapter-"+b.id;
  const [n,setN]=useState(()=>{const last=Number(getLocal(key));return usable(last)?last:b.ids.length+1});
  const [target,setTarget]=useState(String(n)),[busy,setBusy]=useState(false);
  function jump(next:number){
    if(!usable(next)||busy)return;
    setTarget(String(next));setN(next);putLocal(key,String(next));
  }
  const rows=b.workshop?.chapters||[];
  return <section className="workshop" aria-label="创作规划">
    <div className="row spread wrap wsNav">
      <form className="row" onSubmit={e=>{e.preventDefault();jump(Number(target))}}>
        <button className="icon" type="button" aria-label="规划上一章" disabled={busy||n===1} onClick={()=>jump(n-1)}><ChevronLeft/></button>
        第<input aria-label="规划章号" type="number" inputMode="numeric" min={1} max={1000000} value={target} disabled={busy} onChange={e=>setTarget(e.target.value)}/>章
        {Number(target)===n?<button className="icon" type="button" aria-label="规划下一章" disabled={busy||n>=1000000} onClick={()=>jump(n+1)}><ChevronRight/></button>:<button type="submit" className="link" disabled={busy||!usable(Number(target))}>前往</button>}
      </form>
      {rows.length>0&&<select aria-label="已保存的规划" value="" disabled={busy} onChange={e=>jump(Number(e.target.value))}>
        <option value="" disabled>已存规划 · {rows.length} 章</option>
        {rows.map(r=><option key={r.chapter} value={r.chapter}>{nth(r.chapter)} · {r.approved===3?"就绪":labels[r.approved]+"待确认"}</option>)}
      </select>}
      {n!==b.ids.length+1&&<button className="link" disabled={busy} onClick={()=>jump(b.ids.length+1)}>回到主线下一章</button>}
    </div>
    <PlanEditor key={n} {...props} n={n} busy={busy} setBusy={setBusy}/>
  </section>
}
function PlanEditor({book:b,n,busy,setBusy,onWrite,onSave,onCopy,canon,onAI}:Props&{n:number;busy:boolean;setBusy:(x:boolean)=>void}){
  const key="qiye-workshop-"+b.id+"-"+n;
  const saved=workshopChapter(b.workshop,n)||blankPlan(n);
  const prior=workshopChapter(b.workshop,n-1);
  const steps=useRef<HTMLDivElement>(null);
  const [temp,setTemp]=useState(()=>readTemp(key,n));
  const row=temp?.current??saved;
  const [stage,setStage]=useState(row.approved),[error,fail]=useState(""),[raw,setRaw]=useState("");
  const [memoryOnly,warn]=useState(false);
  const [undo,setUndo]=useState<Row|null>(null);
  const dirty=!eq(row,saved), conflict=dirty&&temp&&!eq(saved,temp.base);
  const partial=row.from!==1||row.to!==row.beats.length;
  const advance=stage===row.approved&&stage<3;
  const source={chapters:[row]};
  function change(current:Row,base=temp?.base||saved){
    fail("");
    const value=eq(current,saved)?null:{current,base};
    setTemp(value);warn(!putLocal(key,value?JSON.stringify(value):null));
  }
  function update(p:Parameters<typeof editPlan>[1]){change(editPlan(row,p))}
  function switchStage(i:number){
    setStage(i);setRaw("");fail("");setUndo(null);
    if(steps.current&&steps.current.getBoundingClientRect().top<0)steps.current.scrollIntoView({block:"start"});
  }
  function reset(){change(saved);switchStage(saved.approved)}
  async function save(approve=false){
    if(conflict||busy)return;
    if(approve&&!advance)return;
    fail("");setBusy(true);
    try{
      const v=approve?{...row,approved:stage+1}:row;
      const data=saveWorkshopChapter(b.workshop,v);
      if(!await onSave(data)){fail("保存未完成，已保留编辑内容。同步书房后请再核对。");return}
      setTemp(null);putLocal(key,null);warn(false);setUndo(null);
      if(approve)switchStage(stage+1);
    }catch(e){fail(e instanceof Error?e.message:"保存规划失败")}
    finally{setBusy(false)}
  }
  function beats(next:string[]){update({beats:next})}
  function move(i:number,j:number){
    const items=[...row.beats];
    [items[i],items[j]]=[items[j],items[i]];beats(items);
  }
  const visibleBeats=row.beats.length?row.beats:[""];
  function paste(){
    try{const next=importStage(row,stage,raw);setUndo(row);change(next);setRaw("")}
    catch(e){fail(e instanceof Error?e.message:"无法导入规划")}
  }
  async function generate(){
    if(!onAI||busy)return;
    fail("");setBusy(true);
    try{const text=await onAI(planTask(b,row,stage,canon));const next=importStage(row,stage,text);setUndo(row);change(next)}
    catch(e){fail(e instanceof Error?e.message:"规划生成失败")}
    finally{setBusy(false)}
  }
  return <fieldset className="wsCard card" disabled={busy}>
    <div className="row spread wrap">
      <h3>{nth(n)}{b.ids[n-1]&&" · "+b.chapters[b.ids[n-1]].title}</h3>
      <span className="wsStatus" role="status">{busy?"正在保存":dirty?memoryOnly?"未保存 · 暂存空间不足":"未保存 · 本页暂存":workshopChapter(b.workshop,n)?"已同步":"尚未保存"}</span>
    </div>
    <div className="wsSteps" ref={steps}>
      {labels.map((name,i)=><button key={name} aria-current={i===stage?"step":undefined} onClick={()=>switchStage(i)}>
        <span className={row.approved>i?"wsDone":""}>{row.approved>i?<Check aria-label="已确认"/>:i+1}</span>{name}
      </button>)}
    </div>
    <p className="wsSub">{descriptions[stage]}</p>
    {conflict&&<div role="alert" className="wsAlert">云端规划已有更新。请比对后选择保留的版本。
      <details><summary>查看云端规划</summary><pre>{JSON.stringify(saved,null,2)}</pre></details>
      <div className="row wrap"><button className="link" onClick={reset}>使用云端版本</button>
        <button className="link" onClick={()=>change({...row,approved:0},saved)}>保留本页内容并重新确认</button></div>
    </div>}
    {stage===0&&prior&&prior.approved>=1&&!row.arc.trim()&&<button className="link" onClick={()=>update({arc:prior.arc})}><Copy/>沿用上一章的微卷目标</button>}
    {stage>0&&stage<3&&row.arc&&<details className="wsEarlier">
      <summary>{stage===1?"回看微卷目标":"回看微卷与沙盘"}</summary>
      <pre>{[row.arc,...stage===2?sandbox.map(([k,title])=>row[k]&&title+" · "+row[k]):[]].filter(Boolean).join("\n\n")}</pre>
    </details>}
    {stage===0&&<label className="field">微卷目标与本章转折
      <textarea value={row.arc} rows={6} maxLength={6000} placeholder="例如，三章内查清退信去了哪里。本章让小满发现第二处邮戳，但暂时不揭开发信人。" onChange={e=>update({arc:e.target.value})}/>
    </label>}
    {stage===1&&<div className="wsSandbox">
      {sandbox.map(([k,title,hint])=><label className="field" key={k}>{title}
        <textarea rows={k==="scene"?3:4} maxLength={6000} value={row[k]} placeholder={hint} onChange={e=>update({[k]:e.target.value})}/>
      </label>)}
    </div>}
    {stage===2&&<div className="wsBeats">
      {visibleBeats.map((beat,i)=><div className="wsBeat" key={i}>
        <span>{String(i+1).padStart(2,"0")}</span>
        <textarea aria-label={"节拍 "+(i+1)} value={beat} rows={2} maxLength={1200} placeholder="谁做了什么？这一步改变了什么？" onChange={e=>{const list=[...row.beats];list[i]=e.target.value;beats(list)}}/>
        <div className="wsBeatActions">
          <button className="icon" aria-label={"上移节拍 "+(i+1)} disabled={!i} onClick={()=>move(i,i-1)}><ArrowUp/></button>
          <button className="icon" aria-label={"下移节拍 "+(i+1)} disabled={i+1>=row.beats.length} onClick={()=>move(i,i+1)}><ArrowDown/></button>
          <button className="icon" aria-label={"移除节拍 "+(i+1)} disabled={!row.beats.length} onClick={()=>{setUndo(row);beats(row.beats.filter((_,j)=>i!==j))}}><Trash2/></button>
        </div>
      </div>)}
      <button className="link" onClick={()=>beats([...visibleBeats,""])} disabled={row.beats.length>=64}><Plus/>添加节拍</button>
    </div>}
    {stage<3&&<>
      <div className="row wrap spread">
        <span className="row wrap"><button className="link" onClick={()=>onCopy(planTask(b,row,stage,canon))}><Copy/>复制{labels[stage]}规划任务</button>
        {onAI&&<button className="link" onClick={()=>void generate()}><Sparkles/>{busy?"规划生成中…":"AI 生成"+labels[stage]+"方案"}</button>}</span>
        {undo&&<button className="link" onClick={()=>{change(undo);setUndo(null)}}>还原到上次导入或删除前</button>}
      </div>
      <details key={stage} className="wsImport"><summary>导入 ChatGPT 的{labels[stage]}方案</summary>
        <p className="wsSub">粘贴任务返回的 JSON。替换仅影响当前步骤，保存前可还原。</p>
        <textarea rows={4} aria-label="规划 JSON" value={raw} maxLength={40000} placeholder={JSON.stringify(workshopFields[stage])} onChange={e=>setRaw(e.target.value)}/>
        <button className="link" disabled={!raw.trim()} onClick={paste}>替换本步内容</button>
      </details>
    </>}
    {stage===3&&row.approved===3&&<>
      <div className="wsRanges">
        <button aria-pressed={!partial} onClick={()=>update({from:1,to:row.beats.length})}>整章 · {row.beats.length} 拍</button>
        {row.beats.length>4&&beatRanges(row.beats.length).map(({from,to})=>
          <button key={from} aria-pressed={row.from===from&&row.to===to} onClick={()=>update({from,to})}>第 {from}–{to} 拍</button>)}
      </div>
      <div className="row wrap wsSelect">
        从<select aria-label="起始节拍" value={row.from} onChange={e=>update({from:+e.target.value,to:Math.max(row.to,+e.target.value)})}>
          {row.beats.map((_,i)=><option key={i} value={i+1}>第 {i+1} 拍</option>)}
        </select>到<select aria-label="结束节拍" value={row.to} onChange={e=>update({to:+e.target.value})}>
          {row.beats.map((_,i)=>i+1>=row.from&&<option key={i} value={i+1}>第 {i+1} 拍</option>)}
        </select>
      </div>
      <ol className="wsPreview" start={row.from}>{row.beats.slice(row.from-1,row.to).map((v,i)=><li key={i}>{v}</li>)}</ol>
      <details><summary>查看本次写作会带入的完整规划</summary><pre>{approvedPlan(source,n)}</pre></details>
      <p className="wsSub">分批时在编辑器逐批接写。全部完成后，回到这里选择「整章」并保存，再核对全文与记忆后提交。</p>
      {b.locked&&<div className="row wsLock"><LockKeyhole/>执笔已锁定，仍可规划和保存。解锁后才能开始写作。</div>}
    </>}
    {dirty&&row.approved<saved.approved&&<p className="wsAlert">原有内容已保留。请从「{labels[row.approved]}」起重新确认，之后才能将规划用于执笔。</p>}
    {error&&<p role="alert" className="wsAlert">{error}</p>}
    <div className="wsActions row spread wrap">
      <div className="row wrap">
        <button className={stage===3&&dirty?"primary":"plain"} disabled={!dirty||!!conflict} onClick={()=>void save()}><Save/>{stage===3&&row.approved===3?"保存范围":"保存规划"}</button>
        {dirty&&<button className="link" onClick={reset}>放弃修改</button>}
      </div>
      {advance?<button className="primary" disabled={!!conflict} onClick={()=>void save(true)}><Check/>确认{labels[stage]}并保存</button>
        :stage<3||row.approved<3?<button className="plain" onClick={()=>switchStage(row.approved)}>前往{labels[row.approved]}</button>
        :<button className="primary" disabled={!!b.locked||dirty} onClick={()=>onWrite(n,partial?"仅撰写所选第 "+row.from+"–"+row.to+" 拍，返回本批新增正文和新增记忆，不重复已有内容。":"按本章已确认的规划完成整章，检查节拍、人物认知和行动代价。")}><PenLine/>{partial?"分批执笔":"整章执笔"}</button>}
    </div>
  </fieldset>
}
