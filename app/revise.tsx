"use client";

import {useEffect, useMemo, useRef, useState, type RefObject} from "react";
import {Check, Copy, Highlighter, Sparkles, Undo2} from "lucide-react";
import type {Book,Chapter} from "../lib/story";
import {
 changedMiddle,compare,render,repairQuote,reviseDraft,revisionPrompt,selection,spans,styleStats,
 type Change,type Span,type Target
} from "../lib/revise";
import "./revise.css";

type Props={
 book:Book;draft:Chapter;at?:number;editor:RefObject<HTMLTextAreaElement|null>;
 onChange:(d:Chapter)=>void;onCopy:(s:string)=>void;onAI?:(prompt:string)=>Promise<string>;busy:boolean;
 /** An instruction handed over from the audit panel; `n` changes on every hand-over. */
 seed?:{text:string;n:number}
};

const instructions=["删减解释，保留动作细节","让台词更符合人物身份","强化动作的因果衔接"];
const errorText=(e:unknown)=>e instanceof Error?e.message:"修稿失败，请重试";

function Style({book,body,at}:{book:Book;body:string;at:number}){
 const stats=useMemo(()=>styleStats(body,book.ids.slice(0,at).slice(-3).map(id=>book.chapters[id].body)),[book,body,at]);
 return <div className="rv-stats">
  <div className="row wrap"><span>平均每句约 <b>{stats.mean}</b> 字</span><span>引号内文字约 <b>{stats.dialogue}%</b></span></div>
  <div>与此前三章末尾各 1.2 万字比对，摘录最多五句重复内容，供取舍。</div>
  {stats.repeated.length?stats.repeated.map(s=><p key={s}>「{s}」</p>):<div>未发现八字以上的重复整句。</div>}
 </div>;
}

function Pair({change}:{change:Change}){
 const {head,removed,inserted,tail}=changedMiddle(change.text,change.next);
 return <div className="rv-pair">
  <div><b>原文</b><p>{head}{removed&&<mark>{removed}</mark>}{tail}</p></div>
  <div><b>修订</b><p>{head}{inserted&&<mark>{inserted}</mark>}{tail}</p></div>
 </div>;
}

function QuoteRepair({draft,index,onChange,busy}:Pick<Props,"draft"|"onChange"|"busy">&{index:number}){
 const [text,set]=useState("");
 const note=draft.notes[index];
 const valid=!!text.trim()&&draft.body.includes(text.trim());
 return <div className="rv-repair">
  <b>{note.key} · 引句已改变</b>
  <div>{note.value}</div><div>原引句「{note.quote}」</div>
  <div className="row wrap"><input aria-label={"更新"+note.key+"的引句"} placeholder="从新正文摘录可佐证此事的原句" value={text} onChange={e=>set(e.target.value)}/>
   <button type="button" className="plain" disabled={busy||!valid} onClick={()=>onChange(repairQuote(draft,index,text))}>更新引句</button>
  </div>
  {!!text&&!valid&&<small>新引句需与正文逐字一致</small>}
 </div>;
}

export function Revise({book,draft,editor,onChange,onCopy,onAI,busy,seed,at=book.ids.length}:Props){
 const box=useRef<HTMLDetailsElement>(null);
 const [open,show]=useState(false),[stats,showStats]=useState(false);
 const [target,setTarget]=useState<Target|null>(null),[changes,setChanges]=useState<Change[]>([]);
 const [inst,direct]=useState(""),[keep,pin]=useState(""),[answer,paste]=useState("");
 const [warning,warn]=useState(""),[running,wait]=useState(false);
 const {body}=draft;
 const paragraphs=useMemo(()=>open?spans(body):[],[open,body]);
 const stale=!!target&&render(target.body,changes)!==body;
 const locked=busy||running||!!book.locked;
 const applied=changes.filter(x=>x.accepted).length;
 const total=changes.filter(x=>x.text!==x.next).length;
 const proposed=target&&!stale&&changes.length?render(target.body,changes.map(c=>({...c,accepted:true}))):body;
 const affected=draft.notes.filter(n=>body.includes(n.quote)&&!proposed.includes(n.quote));
 const invalid=draft.notes.filter(n=>!body.includes(n.quote));
 function take(parts:Span[],label:string){
  if(!parts.length){warn("请先在上方正文中选中文字，或直接选一段。");return}
  setTarget({body,parts,label});setChanges([]);paste("");pin("");warn("");
 }
 function pick(auto=false){
  const el=editor.current;
  const chosen=el?selection(body,el.selectionStart,el.selectionEnd):[];
  if(chosen.length||!auto)take(chosen,"编辑器选区");
 }
 function preview(t:Target,raw:string){
  try{setChanges(compare(t,raw,keep));warn("")}
  catch(e){setChanges([]);warn(errorText(e))}
 }
 async function prepare(ai:boolean){
  if(!target||locked||stale||applied)return;
  try{
   warn("");
   const prompt=revisionPrompt(book,target,inst,keep);
   if(!ai){onCopy(prompt);return}
   if(!onAI)return;
   wait(true);
   const raw=await onAI(prompt);
   paste(raw);preview(target,raw);
  }catch(e){warn(errorText(e))}
  finally{wait(false)}
 }
 function apply(index:number,accept:boolean){
  if(!target||locked||stale)return;
  const next=changes.map((c,i)=>c.text!==c.next&&(index===-1||index===i)?{...c,accepted:accept}:c);
  try{
   onChange(reviseDraft(draft,target.body,changes,next));
   setChanges(next);warn("");
  }catch(e){warn(errorText(e))}
 }
  useEffect(()=>{
  if(!seed)return;
  direct(seed.text);
  // Opening the panel takes the editor selection that the audit panel just made.
  if(box.current&&!box.current.open)box.current.open=true;else pick(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[seed?.n]);
 if(!body.trim()&&!target)return null;
 return <details ref={box} className="rv" onToggle={e=>{
  if(e.target!==e.currentTarget)return;
  const isOpen=e.currentTarget.open;
  show(isOpen);
  if(!isOpen)showStats(false);
  if(isOpen&&!target)pick(true);
 }}>
  <summary>选段修稿{invalid.length?" · "+invalid.length+" 处引句待核对":applied?" · 已采纳 "+applied+" 段":""}</summary>
  {open&&<div className="rv-tools">
   {applied>0&&<p className="rv-info">已写入当前草稿。切换范围后，对照和本轮撤销记录将清空。</p>}
   <div className="row wrap rv-picker">
    <button type="button" className="plain" disabled={locked} onClick={()=>pick()}><Highlighter/>取用选区</button>
    <select disabled={locked} value="" aria-label="按段落选取" onChange={e=>{
     const i=Number(e.target.value);if(e.target.value!=="")take([paragraphs[i]],"第 "+(i+1)+" 段");
    }}>
     <option disabled value="">按段落选取</option>
     {paragraphs.map((s,i)=><option key={s.start} value={i}>第 {i+1} 段　{s.text.slice(0,20)}{s.text.length>20?"…":""}</option>)}
    </select>
    <button type="button" className="plain" disabled={locked} onClick={()=>take(paragraphs,"全章")}>全章</button>
   </div>
   {!target&&<p className="rv-info">可在上方正文中划选一小句或多段，再点「取用选区」。</p>}
   {warning&&<p role="alert" className="rv-warn">{warning}</p>}
   {stale&&<p role="alert" className="rv-warn">正文已更改，旧建议暂停采纳。请重新选取范围。</p>}
   {target&&!stale&&<>
    <div className="rv-quote"><b>{target.label}　·　{target.parts.length} 段</b><div>{target.parts.map(x=>x.text).join("\n")}</div></div>
    {!applied&&<>
     <label>修稿要求
      <textarea rows={2} value={inst} disabled={locked} onChange={e=>direct(e.target.value)} placeholder="希望怎样修改这段文字？"/>
     </label>
     <div className="row wrap rv-chips">{instructions.map(s=><button type="button" key={s} disabled={locked} onClick={()=>direct(s)}>{s}</button>)}</div>
     <label>必须保留的原句（可选）
      <textarea rows={2} disabled={locked} value={keep} placeholder="每行一句，采纳前逐字核对" onChange={e=>{pin(e.target.value);setChanges([]);warn("")}}/>
     </label>
     <div className="row wrap">
      <button type="button" className="plain" disabled={locked} onClick={()=>void prepare(false)}><Copy/>复制修稿任务</button>
      {onAI&&<button type="button" className="primary" disabled={locked} onClick={()=>void prepare(true)}><Sparkles/>{running?"修稿中…":"AI 修稿"}</button>}
     </div>
     <p className="rv-info">任务含所选文字、前后各至多 400 字、视角、文风与创作约束。{onAI?"AI 修稿将发给已配置的模型。":""}</p>
     <label>修订结果
      <textarea rows={3} value={answer} disabled={locked} placeholder="粘贴修订正文，每段一行，保留原段数" onChange={e=>{paste(e.target.value);setChanges([]);warn("")}}/>
     </label>
     <div><button type="button" className="plain" disabled={locked||!answer.trim()} onClick={()=>preview(target,answer)}>对照修改</button></div>
    </>}
    {changes.length>0&&<>
     <div className="row wrap spread" role="status">
      <b>{total?"已采纳 "+applied+" / "+total+" 处":"所选文字未发生变化"}</b>
      <div className="row wrap">
       {applied>0&&<button type="button" className="link" disabled={locked} onClick={()=>apply(-1,false)}><Undo2/>撤销本轮</button>}
       {total>1&&applied<total&&<button type="button" className="plain" disabled={locked} onClick={()=>apply(-1,true)}>全部采纳</button>}
      </div>
     </div>
     {affected.length>0&&<p className="rv-warn">全部采纳将改变以下记忆的引句，请核对后更新。{affected.map(n=>n.key).join("、")}</p>}
     <div className="rv-diffs">{changes.map((c,i)=>c.text===c.next?null:
      <div key={c.start} className={"rv-diff"+(c.accepted?" accepted":"")}>
       <div className="row spread wrap"><b>片段 {i+1}</b>
        <button type="button" className={c.accepted?"link":"plain"} disabled={locked} onClick={()=>apply(i,!c.accepted)}>
         {c.accepted?<><Undo2/>撤销本段</>:<><Check/>采纳本段</>}
        </button>
       </div>
       <Pair change={c}/>
      </div>
     )}</div>
    </>}
   </>}
   {draft.notes.map((n,i)=>body.includes(n.quote)?null:<QuoteRepair key={i+"-"+n.key+"-"+n.quote} draft={draft} index={i} onChange={onChange} busy={locked}/>)}
   <details onToggle={e=>showStats(e.currentTarget.open)}><summary>文风速览 · 本地统计</summary>
    {stats&&<Style book={book} body={body} at={at}/>}
   </details>
  </div>}
 </details>;
}
