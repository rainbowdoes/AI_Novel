"use client";
import {useState,useEffect,useMemo,useRef} from "react";
import {BookOpen,ChevronRight,LibraryBig,LockKeyhole,Search,EyeOff} from "lucide-react";
import {nth,type Book,type Note} from "../lib/story";
import "./review-extra.css";
import type {Lore} from "../db/lore";
type Index=Omit<Lore,"fields">;
type ApiResult={loreRev:number,items:Lore[],total:number};
async function get(book:Book,scope:string,signal?:AbortSignal,key?:string,offset=0,index=true):Promise<ApiResult>{
 const p=new URLSearchParams({id:book.id,scope,offset:String(offset)});
 if(key)p.set("key",key);else if(index)p.set("index","1");
 const res=await fetch("/api/lore?"+p,{cache:"no-store",signal});
 const v=await res.json() as ApiResult;
 if(!res.ok||book.loreRev!==v.loreRev)throw new Error("设定有更新或未能读入，请点击云朵同步");
 return v;
}
async function all(book:Book,scope:string,signal?:AbortSignal,index=true){
 const out:Lore[]=[];
 for(;;){const page=await get(book,scope,signal,undefined,out.length,index);out.push(...page.items);if(!page.items.length||out.length>=page.total)return out}
}
export async function exportLore(b:Book){
 const [canon,plan]=await Promise.all(["canon","plan"].map(scope=>all(b,scope,undefined,false)));
 const href=URL.createObjectURL(new Blob([JSON.stringify({format:"qiye-lore/1",book:b,entries:[...canon,...plan]},null,2)],{type:"application/json;charset=utf-8"}));
 const a=document.createElement("a");a.href=href;a.download=b.id+"-"+b.title+"-V"+b.loreRev+".json";a.click();setTimeout(()=>URL.revokeObjectURL(href),1500);
}
export function LorePanel({b}:{b:Book}){
 const [scope,setScope]=useState("canon"),[index,setIndex]=useState<Index[]>([]),[kind,filter]=useState("全部"),[q,search]=useState("");
 const [current,open]=useState(""),[item,detail]=useState<Lore|null>(null),[err,fail]=useState(""),[loading,wait]=useState(true);
 useEffect(()=>{if(scope==="facts")return;
 const ac=new AbortController();fail("");wait(true);
 all(b,scope,ac.signal).then(xs=>{if(!ac.signal.aborted){setIndex(xs);wait(false)}}).catch(e=>{if(!ac.signal.aborted)fail(e.message)});
 return()=>ac.abort()},[b,scope]);
 useEffect(()=>{if(!current)return;const ac=new AbortController();fail("");
 get(b,scope,ac.signal,current).then(r=>{if(!ac.signal.aborted)detail(r.items[0]||null)}).catch(e=>{if(!ac.signal.aborted)fail(e.message)});
 return()=>ac.abort()},[b,scope,current]);
 const visible=index.filter(x=>(kind==="全部"||x.kind===kind)&&[x.key,x.name,...x.aliases].some(n=>n.toLowerCase().includes(q.toLowerCase().trim())));
 return <section className="desk lore">
 <div className="deskTitle"><div><small>{b.title}　/　{b.id}　·　设定 V{b.loreRev}</small><h2>记忆库</h2></div>
 {b.locked&&<span className="gate"><LockKeyhole/>执笔锁定</span>}</div>
 <div className="loreTabs">{[["canon","基础设定"],["facts","已发生事实"],["plan","幕后计划"]].map(([k,label])=><button key={k} className={k===scope?"active":""} onClick={()=>{setIndex([]);setScope(k);filter("全部");search("");open("");detail(null);fail("");wait(k!=="facts")}} disabled={k===scope}>{k==="plan"?<EyeOff/>:k==="canon"?<LibraryBig/>:<BookOpen/>}{label}</button>)}</div>
 {scope==="facts"?<Facts book={b}/>:<>
 <div className="row spread wrap loreSearch"><div className="searchField"><Search/><input placeholder="查找名称、别名或编号" value={q} onChange={e=>search(e.target.value)}/></div><small>{scope==="plan"?"仅供导演查看 · 尚未发生":"作者档案"}　{visible.length} 条</small></div>
 {scope==="canon"&&<div className="filters">{["全部","角色","能力","地点","规则","机构","创作约束"].filter(k=>k==="全部"||index.some(x=>x.kind===k)).map(k=><button key={k} className={kind===k?"active":""} onClick={()=>filter(k)}>{k}</button>)}</div>}
 {err?<p role="alert">{err}</p>:loading?<p className="hint">正在读取目录…</p>:!visible.length?<p className="blank">没有匹配的条目。</p>:visible.map(x=><div className="loreEntry" key={x.key}><button aria-expanded={current===x.key} onClick={()=>{detail(null);open(current===x.key?"":x.key)}}><span className="tag">{x.kind}</span><b>{x.name}</b><small>{x.key}</small><ChevronRight/></button>
 {current===x.key&&(item?.key===x.key?<dl>{Object.entries(item.fields).map(([field,v])=><div key={field}><dt>{field}</dt><dd>{v}</dd></div>)}</dl>:<small>正在读取…</small>)}</div>)}
 </>}
 </section>
}

type Fact=Note & {chapterNo:number; chapterId:string; index:number; snapshot?:unknown};
const isSnapshot=(n:Fact)=>n.kind==="状态"&&!!n.snapshot;
function SourceExcerpt({body,quote}:{body:string;quote:string}){
 const [show,setShow]=useState(false),[index,setIndex]=useState(0);
 const frame=useRef<HTMLDivElement>(null),mark=useRef<HTMLElement>(null);
 const hits=useMemo(()=>{
  const out:number[]=[];
  if(quote)for(let pos=body.indexOf(quote);pos>=0;pos=body.indexOf(quote,pos+quote.length))out.push(pos);
  return out
 },[quote,body]);
 const offset=hits[index]??hits[0];
 useEffect(()=>{
  if(!show||!mark.current||!frame.current)return;
  const box=frame.current;
  box.scrollTop=mark.current.offsetTop-box.clientHeight*.33;
  box.scrollIntoView({block:"nearest"})
 },[show,offset]);
 if(!hits.length)return <small>引句未能定位，请核对原文。</small>;
 const paragraph=body.slice(0,offset).split(/\r?\n/).filter(line=>line.trim()).length+(offset===0||/\n\s*$/.test(body.slice(0,offset))?1:0);
 return <>
  <button className="source factQuote" aria-expanded={show} onClick={()=>setShow(!show)}>
   <span>「{quote}」</span><span>{show?"收起原文":"定位原文"}<ChevronRight/></span>
  </button>
  {show&&<div className="factSource">
   <div className="row spread wrap"><small>原文 · 第 {Math.max(1,paragraph)} 段</small>
    {hits.length>1&&<button className="link" onClick={()=>setIndex((index+1)%hits.length)}>下一处 · {index+1} / {hits.length}</button>}
   </div>
   <div ref={frame} className="factText" role="region" aria-label="章节原文" tabIndex={0}>
    {body.slice(0,offset)}<mark ref={mark}>{quote}</mark>{body.slice(offset+quote.length)}
   </div>
  </div>}
 </>
}
function Facts({book:b}:{book:Book}){
 const [query,setQuery]=useState(""),[kind,setKind]=useState("全部"),[limit,setLimit]=useState(24);
 const facts=useMemo(()=>b.ids.slice(0,b.ids.length-Number(b.pending))
  .flatMap((id,n)=>b.chapters[id].notes.map((note,index):Fact=>({...note,chapterNo:n+1,chapterId:id,index})))
  .sort((x,y)=>y.chapterNo-x.chapterNo),[b]);
 const found=useMemo(()=>{
  const words=query.trim().toLowerCase().replace(/第\s*(\d+)\s*章/g,"第$1章").split(/\s+/).filter(Boolean);
  return facts.filter(n=>{
   if(kind!=="全部"&&!(kind==="快照"?isSnapshot(n):kind===n.kind&&!isSnapshot(n)))return false;
   if(!words.length)return true;
   const fields=[n.key,n.who,n.stage,n.kind,n.value,n.quote,b.chapters[n.chapterId].title].join(" ").toLowerCase();
   return words.every(w=>{
    const no=/^第?(\d+)章?$/.exec(w);
    if(no)return n.chapterNo===Number(no[1]);
    if(/^第[零一二三四五六七八九十百]+章$/.test(w))return w===nth(n.chapterNo);
    return fields.includes(w)
   })
  })
 },[b,facts,query,kind]);
 if(!facts.length)return <div className="blank">尚无已发生事实。设定和计划不会自动转为剧情记录。</div>;
 const kinds=new Set(facts.map(n=>isSnapshot(n)?"快照":n.kind));
 const order=["人物","事件","关系","认知","伏笔","状态","快照"];
 return <div className="factList">
  <div className="row spread wrap loreSearch">
   <div className="searchField"><Search/><input type="search" aria-label="搜索已定稿事实" placeholder="人物、引句或章号，可用空格组合" value={query}
    onChange={e=>{setQuery(e.target.value);setLimit(24)}}/></div>
   <small aria-live="polite">定稿事实　{found.length} / {facts.length} 条</small>
  </div>
  <div className="filters">{["全部",...order,...[...kinds].filter(k=>!order.includes(k))].filter(k=>k==="全部"||kinds.has(k)).map(k=>
   <button key={k} className={kind===k?"active":""} aria-pressed={kind===k} onClick={()=>{setKind(k);setLimit(24)}}>{k}</button>)}
  </div>
  {!found.length&&<div className="blank">没有匹配的定稿事实。<button className="link" onClick={()=>{setQuery("");setKind("全部");setLimit(24)}}>清空条件</button></div>}
  {found.slice(0,limit).map(n=><div className="factRecord" key={n.chapterId+"-"+n.index}>
   <div className="row spread wrap"><div className="row wrap"><span className="tag">{isSnapshot(n)?"快照":n.kind}</span><b>{n.who&&n.who+" · "}{n.key}</b>{n.stage&&<span className="factStage">{n.stage}</span>}</div>
    <small>{nth(n.chapterNo)} · {b.chapters[n.chapterId].title}</small></div>
   {isSnapshot(n)?<details><summary>查看章末状态</summary><pre>{JSON.stringify(n.snapshot,null,2)}</pre></details>:<p>{n.value}</p>}
   <SourceExcerpt quote={n.quote} body={b.chapters[n.chapterId].body}/>
  </div>)}
  {found.length>limit&&<button className="plain full" onClick={()=>setLimit(v=>v+24)}>查看更多 · 还有 {found.length-limit} 条</button>}
 </div>
}
