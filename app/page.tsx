"use client";
import {ReviewReader,ReviewList,useReview} from "./review";
import {Workshop} from "./workshop";
import {Revise} from "./revise";
import {useMaterials,Sources,AuditPanel,Arcs,type Annotations} from "./director-panels";
import {writingTask,collectDraft,extractionTask,parseExtraction} from "../lib/director";
import {tierScale} from "../lib/ai";
import {lintDraft,bannedWords,type LintResult} from "../lib/lint";
import {useAI,type Ask} from "./use-ai";
import {AISettings} from "./ai-settings";
import {isPartialPlan} from "../lib/workshop";
import {exportFull,isFullBackup,restoreFull} from "../lib/backup";
import {LorePanel} from "./lore-panel";
import { useMemo,useState, useRef, useEffect, type ReactNode, type FormEvent } from "react";
import { LibraryBig, ChevronDown, BookOpen, Clapperboard, Brain, CloudCheck, Settings2, Settings, PanelLeftClose, PanelLeftOpen, Search, Plus, Bookmark, Sun, Moon, Maximize, Minimize, History, ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Check, X, PenLine, BookMarked, GitBranch, Download, Upload, RefreshCw, LoaderCircle, Copy, FileText, Sparkles, PencilLine, Trash2, ArrowUp, BookPlus, ScrollText, SlidersHorizontal, TriangleAlert, List, NotebookPen, Feather, Eye, EyeOff, FilePlus2, ClipboardPaste, WandSparkles, CircleHelp, CloudOff, Send, RotateCcw, LockKeyhole, Ellipsis, ListFilter } from "lucide-react";
import { type Book,type Card,type Note,type Chapter,demo,bookBase,nth,notesFor,validate,validateNotes,categories,stages,size,uid,add,adopt,setLine,line,readAnswer,proseChapter,check } from "../lib/story";
import {download,readBackup} from "../lib/transfer";

const freshNote=():Note=>({kind:"人物",key:"",value:"",quote:"",stage:"埋设",who:""});
const empty=():Chapter=>({title:"",body:"",notes:[]});
const initial=demo();
type Mode="阅读"|"导演"|"记忆库"|"待审";
const modes=[["阅读",BookOpen],["导演",Clapperboard],["记忆库",Brain]] as const;
const initPrefs={font:"宋体",size:19,width:720,spacing:2.05,color:"白昼"};
type Candidate={title:string,body:string,text:string,error?:string,done?:boolean};
const fetchDB=async(id="",b?:Book)=>{
 const r=await fetch("/api/books"+(id?"?id="+encodeURIComponent(id):""),b?{method:"POST",headers:{"Content-Type":"application/json","X-Qiye":"save"},body:JSON.stringify(b)}:{cache:"no-store"});
 if(!r.headers.get("content-type")?.includes("json"))throw new Error("请检查登录和网络状态");
 const v=await r.json() as {error?:string,rev:number,updated:number,cards:Card[],book:Book};if(!r.ok)throw new Error(v.error||"读取失败");return v
};
function Icon({title,children,action,on=false,extra=""}:{title:string,children:ReactNode,action:()=>void,on?:boolean,extra?:string}){
 return <button type="button" className={"icon "+extra+(on?" on":"")} onClick={action} title={title} aria-label={title}>{children}</button>
}
function Cover({title,small=false}:{title:string,small?:boolean}){
 return <div aria-hidden className={"cover "+(small?"small ":"")+(title==="雾港来信"?"fog":"tone"+(title.charCodeAt(0)%3))}><span>{title.slice(0,9)}</span></div>
}
function Field({label,v,change,hint="",area=0,secret=false,required=false}:{label:string,v:string,change:(s:string)=>void,hint?:string,area?:number,secret?:boolean,required?:boolean}){
 const props={value:v,onChange:(e:{target:{value:string}})=>change(e.target.value),placeholder:hint,required};
 return <label className="field">{label}{area?<textarea rows={area} {...props}/>:<input type={secret?"password":"text"} autoComplete="off" {...props}/>}</label>
}
function Choice({items,v,change}:{items:string[],v:string,change:(s:string)=>void}){
 return <div className="choice">{items.map(item=><button key={item} type="button" className={item===v?"pick":""} onClick={()=>change(item)}>{item}</button>)}</div>
}
export default function Home(){
 const [b,setB]=useState<Book>(initial),[cards,setCards]=useState<Card[]>([]),[status,setStatus]=useState("正在同步"),[msg,setMsg]=useState(""),[err,setErr]=useState("");
 const [mode,setMode]=useState<Mode>("阅读"),[panel,setPanel]=useState(""),[pop,setPop]=useState(""),[collapsed,collapse]=useState(false),[drawer,showDrawer]=useState(false),[focus,setFocus]=useState(false),[find,setFind]=useState(false),[search,query]=useState(""),[tab,setTab]=useState("章节目录"),[unfold,toggleVol]=useState(true);
 const [prefs,setPrefs]=useState(initPrefs),[form,setForm]=useState<Book>(initial);
 const [task,setTask]=useState("续写"),[draft,setDraft]=useState<Chapter>(empty),[inst,setInst]=useState(""),[scope,setScope]=useState("仅本次"),[paste,setPaste]=useState(""),[trial,setTrial]=useState(0),[archive,setArchive]=useState(0);
 const [category,selectCat]=useState("全部"),[filter,setFilter]=useState(""),[future,showFuture]=useState(false),[note,setNote]=useState<Note>(freshNote),[source,setSource]=useState(""),[edit,setEdit]=useState(-1);
 const ai=useAI(),busy=ai.busy,twoStep=(ai.cfg.flow??"two-step")==="two-step";
 const [copyText,setCopyText]=useState(""),[confirmOp,setConfirmOp]=useState("");
 const [summary,setSummary]=useState(""),[live,setLive]=useState(""),[candidates,setCandidates]=useState<Candidate[]>([]),[lint,setLint]=useState<LintResult|null>(null),[extractFailed,setExtractFailed]=useState(false),[seed,setSeed]=useState<{text:string,n:number}>();
 const reader=useRef<HTMLDivElement>(null),file=useRef<HTMLInputElement>(null),lock=useRef(false),timer=useRef<ReturnType<typeof setTimeout>|null>(null),current=useRef(b);
 const [refreshReview,bumpReview]=useState(0);
 const review=useReview(b.id,mode==="待审",refreshReview);
 function turnReview(n:number){review.select(n);showDrawer(false);top()}
 function switchTab(t:string){
  if(busy)return toast("生成中，请稍候");
  setPop("");setTab(t);toggleVol(true);setFind(false);query("");
  if(t==="待审区"){setMode("待审");showDrawer(false);top()}
  else if(mode==="待审"){setMode("阅读");top()}
 }
 const ix=Math.max(0,b.ids.indexOf(b.pos)),ch=b.chapters[b.pos],isMarked=b.marks.includes(b.pos),night=prefs.color==="夜间",at=task==="改写"?ix:b.ids.length;
 const key="qiye-draft-"+b.id+"-"+task+"-"+(b.ids[at]||b.ids.at(-1)||"start");
 const [desk,showDesk]=useState(""),[saving,setSaving]=useState(false);
 const editor=useRef<HTMLTextAreaElement>(null);
 const activeDesk=desk||(b.locked?"创作沙盘":"章节执笔");
 const materials=useMaterials(b,mode==="导演",refreshReview);
 const prepared=!!materials&&!materials.error;
 const partial=isPartialPlan(b.workshop,at+1);
 const contextData=useMemo(()=>mode==="导演"&&activeDesk==="章节执笔"&&!b.locked?writingTask(b,at,inst,task,materials?.entries??[],draft,[],{scale:tierScale[ai.cfg.tier??"32k"],output:twoStep?"prose":"json"}):{prompt:"",system:"",user:"",sources:[],warnings:[],tokens:0},[mode,activeDesk,b,at,inst,task,materials,draft,ai.cfg.tier,twoStep]);
 const pendingCount=materials?.pending.length??0;
 const recent=b.trials[trial],old=b.archives[archive];
 function toast(s:string){if(timer.current)clearTimeout(timer.current);setMsg(s);timer.current=setTimeout(()=>setMsg(""),3300)}
 function error(e:unknown){toast(e instanceof Error?e.message:"请检查输入")}
 function resetUI(){setPanel("");setPop("");showDrawer(false);setFind(false);query("");setTab("章节目录");setFocus(false);showFuture(false);setFilter("");selectCat("全部")}
 function top(){reader.current?.scrollTo(0,0)}
 function changeMode(m:Mode){if(saving)return toast("正在保存，请稍候");if(busy)return toast("正在生成，停止后可以切换");resetUI();setMode(m);top()}
 function dialog(n:string){setPop("");showDrawer(false);setPanel(n)}
 function swap(book:Book){current.current=book;setB(book);localStorage.setItem("qiye-active",book.id)}
 async function sync(target?:string,stay=false){
  if(lock.current||busy)return;lock.current=true;setStatus("正在同步");
  try{
   const all:Card[]=(await fetchDB()).cards;setCards(all);
   const want=target||localStorage.getItem("qiye-active")||all[0]?.id||"demo";
   const id=all.some(x=>x.id===want)||want==="demo"?want:all[0]?.id||"demo";
   const next=all.some(x=>x.id===id)?(await fetchDB(id)).book:demo();
   validate(next);swap(next);if(stay)bumpReview(i=>i+1);setStatus("已同步");setErr("");
   if(!stay){showDesk("");resetUI();setMode("阅读");setTask("续写");top()}else if(mode==="阅读"&&next.pos!==b.pos){top()}
  }catch(e){setStatus("未同步");setErr(e instanceof Error?e.message:"同步失败，请检查网络")}
  finally{lock.current=false}
 }
 useEffect(()=>{
  try{const saved=localStorage.getItem("qiye-style");if(saved)setPrefs({...initPrefs,...JSON.parse(saved)})}catch{}
  void sync(new URLSearchParams(location.search).get("book")||undefined);
  const esc=(e:KeyboardEvent)=>{if(e.key==="Escape"){setPanel("");setPop("");showDrawer(false);setFocus(false)}};
  const leave=(e:BeforeUnloadEvent)=>{if(lock.current||ai.running.current){e.preventDefault();e.returnValue=""}};
  window.addEventListener("keydown",esc);window.addEventListener("beforeunload",leave);
  return()=>{window.removeEventListener("keydown",esc);window.removeEventListener("beforeunload",leave)}
 },[]);
 useEffect(()=>{
  try{
   const cached=JSON.parse(sessionStorage.getItem(key)||"null");
    setDraft(cached?.draft||(task==="改写"&&ch?structuredClone(ch):empty()));setInst(cached?.inst||"");setScope(cached?.scope||"仅本次");setSummary(cached?.summary||"")
  }catch{setDraft(empty());setInst("");setSummary("")}
  setLint(null);setCandidates([]);setExtractFailed(false);
 },[key]);
 function update(p:Partial<typeof prefs>){const val={...prefs,...p};setPrefs(val);localStorage.setItem("qiye-style",JSON.stringify(val))}
 function working(d:Chapter=draft,i=inst,s=scope,sum=summary){
  setDraft(d);setInst(i);setScope(s);setSummary(sum);
  try{sessionStorage.setItem(key,JSON.stringify({draft:d,inst:i,scope:s,summary:sum}))}catch{toast("浏览器暂存空间不足，请尽快提交正文")}
 }
 async function store(next:Book,after?:()=>void){
  if(busy){toast("请先停止生成");return false}
  if(lock.current){toast("同步中，请稍候");return false}
  try{validate(next)}catch(e){error(e);return false}
  lock.current=true;setStatus("保存中");
  try{
   const {rev,updated}=await fetchDB("",next);
   const saved={...next,rev};swap(saved);
   const item={id:saved.id,rev,title:saved.title,genre:saved.genre,total:saved.ids.length,updated,loreRev:saved.loreRev,locked:saved.locked};
   setCards(a=>[item,...a.filter(x=>x.id!==saved.id)]);setStatus("已同步");setErr("");
   after?.();return true
  }catch(e){
   const note=e instanceof Error?e.message:"保存失败，请检查网络";
   setStatus("未同步");setErr(note);toast(note);return false
  }finally{lock.current=false}
 }
 async function annotate(part:Annotations){
  if(busy||lock.current){toast("书房正在同步，请稍后保存");return false}
  if(!b.rev)return store({...b,...part},()=>toast("已保存到书房"));
  setSaving(true);lock.current=true;setStatus("保存中");
  try{
   const r=await fetch("/api/director",{method:"POST",headers:{"Content-Type":"application/json","X-Qiye":"director"},body:JSON.stringify({id:b.id,rev:b.rev,...part})});
   const result=await r.json() as {rev:number,updated:number,error?:string};
   if(!r.ok)throw Error(result.error||"请重新同步");
   swap({...b,...part,rev:result.rev});
   setCards(xs=>xs.map(x=>x.id===b.id?{...x,rev:result.rev,updated:result.updated}:x));
   setStatus("已同步");setErr("");toast("已保存到书房");return true;
  }catch(e){setStatus("未同步");setErr(e instanceof Error?e.message:"工作区未能保存");error(e);return false}
  finally{lock.current=false;setSaving(false)}
 }
 function mutate(fn:(book:Book)=>void,after?:()=>void){
  if(busy)return toast("生成中，停止后可以修改作品");
  const v=structuredClone(current.current);
  try{fn(v);void store(v,after)}catch(e){error(e)}
 }
 /** Page turns and bookmarks go to /api/reading: no archive rewrite and no revision bump. */
 async function saveReading(v:Book){
  if(!v.rev)return true;
  try{
   const r=await fetch("/api/reading",{method:"POST",headers:{"Content-Type":"application/json","X-Qiye":"reading"},body:JSON.stringify({id:v.id,pos:v.pos,read:v.read,marks:v.marks})});
   if(!r.ok)throw Error(((await r.json().catch(()=>({}))) as {error?:string}).error||"阅读位置未能保存");
   return true;
  }catch(e){const note=e instanceof Error?e.message:"阅读位置未能保存";setErr(note);return false}
 }
 function go(j:number){
  if(!b.ids[j]||busy)return;
  const done=()=>{changeMode("阅读");setTask("续写")};
  if(j===ix)return done();
  const next={...b,pos:b.ids[j],read:Math.max(j+1,b.read)};
  swap(next);done();void saveReading(next);
 }
 function mark(){
  if(!ch||busy)return;
  const next={...b,marks:isMarked?b.marks.filter(i=>i!==b.pos):[...b.marks,b.pos]};
  swap(next);void saveReading(next).then(ok=>ok&&toast(isMarked?"书签已移除":"已加入书签"));
 }
 function newBook(){setForm(bookBase(""));dialog("新建作品")}
 function profile(){if(b.loreRev)return changeMode("记忆库");setForm(structuredClone(b));dialog("作品设置")}
 function start(t="续写"){if(busy)return toast("正在生成中");changeMode("导演");showDesk(b.locked?"创作沙盘":"章节执笔");setTask(t)}
 function style(){setPop(pop==="排版"?"":"排版")}
 function planWrite(n:number,instruction:string){
  if(b.locked||busy||saving)return;
  if(!prepared)return toast("请先同步写作材料");
  if(n>b.ids.length+1||materials?.pending.includes(n)){
   setCopyText("请读取栖页《"+b.title+"》("+b.id+")第 "+n+" 章的 qiye_brief，核对前文和待审衔接。"+instruction+" 按已批准范围执笔，只返回本批，不提交、不批准、不解锁。");
   dialog("复制文本");return;
  }
  const t=n<=b.ids.length?"改写":"续写";
  if(n<=b.ids.length)swap({...b,pos:b.ids[n-1]});
  setTask(t);showDesk("章节执笔");top();
 }
 function persistOrder(v:Book){
  if(inst.trim()&&scope!=="仅本次"){
   const o={scope,note:inst.trim(),anchor:scope==="全书"?"":v.ids[at-1]||""};
   if(!v.orders.some(x=>x.note===o.note&&x.scope===o.scope&&x.anchor===o.anchor))v.orders.push(o);
  }
 }
 function submitDraft(){
  if(partial&&task==="续写")return toast("请先在沙盘切换至整章并核查完整草稿");
  if(b.done&&task==="续写")return toast("请在作品设置中恢复连载");
  const isTrial=task!=="续写";
  mutate(v=>{
   const id=add(v,{...draft,title:draft.title.trim(),body:draft.body.trim()},at,isTrial);
   if(summary.trim())v.summaries={...v.summaries,[id]:summary.trim().slice(0,1200)};
   if(!isTrial)persistOrder(v);
  },()=>{
   sessionStorage.removeItem(key);sessionStorage.removeItem(key+"-audit");setDraft(task==="改写"&&ch?structuredClone(ch):empty());setInst("");setScope("仅本次");setSummary("");setLint(null);setPanel("");
   if(isTrial){setTrial(0);dialog("试稿预览")}else changeMode("阅读")
  })
 }
 function openNote(index=-1,id="",kind="人物"){
  setEdit(index);setSource(id);setNote(index<0?{...freshNote(),kind}:id?b.chapters[id].notes[index]:b.extra[index]);dialog(index<0?"添加记忆":"编辑记忆")
 }
 function saveNote(remove=false){
  mutate(v=>{
   if(!remove&&note.kind==="认知")check(note.who?.trim(),"请注明知情人");
   const rows=source?v.chapters[source].notes:v.extra;
   const row={kind:note.kind,key:note.key.trim(),value:note.value.trim(),quote:source?note.quote.trim():"",...(note.kind==="认知"?{who:note.who}:{}),...(note.kind==="伏笔"?{stage:note.stage}:{})};
   if(remove)rows.splice(edit,1);else if(edit<0)rows.push(row);else rows[edit]=row;
  },()=>{setPanel("");if(note.kind==="计划")showFuture(true);selectCat("全部");toast(remove?"记忆已删除":"记忆已更新")})
 }
 function confirmAction(op:string){setConfirmOp(op);dialog("请确认")}
 function confirmNow(){
  mutate(v=>{
   if(confirmOp==="采用试稿")adopt(v,trial);
   if(confirmOp==="恢复版本")setLine(v,v.archives[archive],v.archives[archive].ids.length-1);
   if(confirmOp==="移除试稿")v.trials.splice(trial,1);
   if(confirmOp==="完结本书"){v.pending=false;v.done=true}
  },()=>{changeMode("阅读");toast("已"+confirmOp)})
 }
 const context=()=>contextData.prompt;
 async function copy(s:string){
  try{await navigator.clipboard.writeText(s);toast("已复制到剪贴板")}catch{setCopyText(s);dialog("复制文本")}
 }
 const onAI=(t:"revise"|"audit"|"plan",json=false)=>ai.ready&&!b.locked?ai.plain(t,json):undefined;
 function runLint(d:Chapter){
  if(!d.body.trim())return setLint(null);
  const constraints=(materials?.entries??[]).filter(x=>x.kind==="创作约束").flatMap(x=>Object.values(x.fields).map(String));
  const plan=b.workshop?.chapters?.find(r=>r.chapter===at+1);
  setLint(lintDraft({body:d.body,length:b.length,previous:b.ids.slice(Math.max(0,at-3),at).map(id=>b.chapters[id].body),
   banned:bannedWords(plan?.limits??"",b.rules,...constraints),partial}));
 }
 function importResult(raw:string){
  const {chapter:{summary:sum,...c},report}=readAnswer(raw);
  const d=collectDraft(draft,c,partial);working(d,inst,scope,partial?summary:(sum??""));runLint(d);setExtractFailed(false);
  toast(report||(partial?"已追加本批草稿":"已放入草稿，核对后再提交"));
 }
 /** Second step: memory and a recap summary from finished prose; quotes are repaired or dropped. */
 async function extractWith(ask:Ask,d:Chapter,segment?:string){
  const t=extractionTask(b,at,d,materials?.entries??[],segment);
  const r=await ask({task:"extract",system:t.system,user:t.user,json:true,temperature:.2});
  if(r.stopped)throw Error("已停止记忆抽取，正文已保留，可点「重新抽取记忆」");
  const x=parseExtraction(r.text,segment??d.body);
  return {next:{...d,notes:segment?[...d.notes,...x.repair.notes]:x.repair.notes},summary:x.summary,report:x.report};
 }
 function ensureAI(){
  if(!ai.ready){dialog("AI 设置");return false}
  if(!prepared){toast("请先同步写作材料");return false}
  if(b.locked){toast("执笔已锁定");return false}
  return true;
 }
 async function generate(){
  if(!ensureAI())return;
  const ctx=contextData,base=draft;
  setCandidates([]);setLint(null);setExtractFailed(false);
  let produced=false;
  try{
   await ai.session(async ask=>{
    const r=await ask({task:"write",system:ctx.system,user:ctx.user,json:!twoStep,temperature:.85},setLive);
    if(!twoStep){
     if(r.stopped)throw Error("已停止生成");
     setPaste(r.text);try{importResult(r.text)}catch(e){error(e);dialog("粘贴结果")}
     return;
    }
    if(!r.text.trim())throw Error("已停止生成");
    const c=proseChapter(r.text,partial),d=collectDraft(base,c,partial);
    working(d,inst,scope,partial?summary:"");runLint(d);produced=true;setLive("");
    if(r.stopped){toast("已停止，保留已生成的部分");setExtractFailed(true);return}
    const x=await extractWith(ask,d,partial?c.body:undefined);
    working(x.next,inst,scope,partial?summary:x.summary);
    toast(x.report||"正文与记忆已放入草稿，核对后再提交");
   });
  }catch(e){if(produced)setExtractFailed(true);error(e)}
  finally{setLive("")}
 }
 async function reextract(d:Chapter=draft){
  if(!ensureAI()||!d.body.trim())return;
  try{
   await ai.session(async ask=>{const x=await extractWith(ask,{...d,notes:[]});working(x.next,inst,scope,x.summary);toast(x.report||"已重新抽取本章记忆与摘要")});
   setExtractFailed(false);
  }catch(e){setExtractFailed(true);error(e)}
 }
 /** Several drafts in parallel with varied temperature; the author picks one. */
 async function generateMany(){
  if(!ensureAI())return;
  if(partial)return toast("分批写作时请逐批生成");
  const ctx=contextData,temps=[.7,.9,1.05];
  const rows:Candidate[]=temps.map(()=>({title:"",body:"",text:""}));
  const show=()=>setCandidates(rows.map(r=>({...r})));show();
  try{
   await ai.session(ask=>Promise.all(temps.map(async(t,i)=>{
    try{
     const r=await ask({task:"write",system:ctx.system,user:ctx.user,json:!twoStep,temperature:t},full=>{rows[i].text=full;show()});
     const c=twoStep?proseChapter(r.text):readAnswer(r.text).chapter;
     rows[i]={...rows[i],text:r.text,title:c.title,body:c.body,done:true};
    }catch(e){rows[i]={...rows[i],error:e instanceof Error?e.message:"生成失败",done:true}}
    show();
   })));
  }catch(e){error(e)}
 }
 async function takeCandidate(row:Candidate){
  setCandidates([]);
  if(!twoStep){try{importResult(row.text)}catch(e){error(e)}return}
  const d={title:row.title,body:row.body,notes:[]};working(d,inst,scope,"");runLint(d);
  await reextract(d);
 }
 const finished=b.ids.slice(0,b.ids.length-Number(b.pending));
 const missing=finished.filter(id=>!b.summaries?.[id]);
 /** Backfill recap summaries for finalized chapters, 12 per run, three requests at a time. */
 async function fillSummaries(){
  if(!ensureAI()||!missing.length)return;
  const ids=missing.slice(0,12),out:Record<string,string>={};
  try{
   await ai.session(async ask=>{
    for(let k=0;k<ids.length;k+=3)await Promise.all(ids.slice(k,k+3).map(async id=>{
     const i=b.ids.indexOf(id),t=extractionTask(b,i,b.chapters[id]);
     const r=await ask({task:"extract",system:t.system,user:t.user,json:true,temperature:.2});
     if(r.stopped)return;
     try{const x=parseExtraction(r.text,b.chapters[id].body);if(x.summary)out[id]=x.summary}catch{/* skip this chapter */}
    }));
   });
  }catch(e){error(e)}
  const n=Object.keys(out).length;
  if(!n)toast("未取得章摘要，请稍后重试");
  else if(await annotate({summaries:{...b.summaries,...out}}))toast("已补全 "+n+" 章摘要"+(missing.length>n?"，还剩 "+(missing.length-n)+" 章":""));
 }
 async function importFile(f:File){
  try{
   const raw=await f.text();
   if(isFullBackup(raw)){
    if(lock.current||busy)return toast("请等待书房同步完成");
    setSaving(true);
    try{const result=await restoreFull(raw);await sync(result.id);toast("已另存为新作品，原书保持不变")}
    finally{setSaving(false)}
    return;
   }
   const books=readBackup(raw,f.name);let n=0;
   for(const book of books){if(await store(book))n++;else break}
   if(n){changeMode("阅读");toast("已导入 "+n+" 部作品")}
  }catch(e){error(e)}
 }
 const allNotes=[...b.extra.map((n,j)=>({...n,j,i:-1,id:""})),...notesFor(b,b.ids.slice(0,Math.min(b.read,b.ids.length-(b.pending?1:0))))];
 const shown=allNotes.filter(n=>(n.kind!=="计划"||future)&&(category==="全部"||n.kind===category)&&(n.key+n.value+n.quote+(n.who||"")).includes(filter)).reverse();
 const end=b.ids.length===ix+1;
 const found=b.ids.map((id,index)=>({id,index,c:b.chapters[id]})).filter(({id,c,index})=>(tab==="章节目录"||b.marks.includes(id))&&(!search||c.title.includes(search)||nth(index+1).includes(search)||(index<b.read&&c.body.includes(search))));
 const sampleCard:Card={id:"demo",title:"雾港来信",genre:initial.genre,rev:0,updated:0,total:initial.ids.length};
 const shelf=cards.some(c=>c.id==="demo")?cards:[...cards,sampleCard];
 function sideSwitch(){if(window.innerWidth<=850)showDrawer(!drawer);else collapse(!collapsed)}
 const scene=<div className="scenery"/>;
 const fontStyle={fontSize:prefs.size,lineHeight:prefs.spacing,fontFamily:prefs.font==="宋体"?"var(--serif)":"var(--sans)",maxWidth:prefs.width};
 return <div className={"app "+(night?"night ":prefs.color==="暖纸"?"cream ":"")+(collapsed?"collapsed ":"")+(drawer?"drawer ":"")+(focus?"focused":"")}>
 <input ref={file} hidden type="file" accept=".json,.txt,.md" onChange={e=>{const f=e.target.files?.[0];if(f)void importFile(f);e.target.value=""}}/>
 <header>
  <div className="headerLeft"><button className="brand" onClick={()=>dialog("我的书架")}><img src="/favicon.svg" alt=""/>栖页</button><i/><button className="shelfBtn" onClick={()=>dialog("我的书架")}><LibraryBig/>我的书架<ChevronDown/></button></div>
  <nav>{modes.map(([m,I])=><button className={mode===m?"active":""} key={m} onClick={()=>changeMode(m)}><I/>{m}{m==="记忆库"?"":<span>模式</span>}</button>)}</nav>
  <div className="headRight"><button className="sync" title="同步书房" onClick={()=>void sync(b.id,true)}>{status==="已同步"?<CloudCheck/>:status==="未同步"?<CloudOff/>:<LoaderCircle className="spin"/>}<span>{status}</span></button><i/><Icon title="设置" action={()=>dialog("书房设置")}><Settings/></Icon><button className="user" aria-label="我的书房" onClick={()=>dialog("书房设置")}>栖</button></div>
 </header>
 <div className="workspace">
 {drawer&&<button className="veil" aria-label="关闭目录" onClick={()=>showDrawer(false)}/>}
 <aside>
  <div className="bookInfo"><button onClick={()=>dialog("我的书架")}><Cover title={b.title} small/><span><strong>{b.title}</strong><small>{b.genre||"未分类"}<em>·</em>{b.id==="demo"?"示例作品":b.locked?"设定 V"+b.loreRev:b.done?"已完结":"连载中"}</small></span></button><Icon title="收起目录" action={sideSwitch}><PanelLeftClose/></Icon></div>
  <div className="catalog"><div className="tabs reviewTabs">{(["章节目录","待审区","书签"]).map(t=><button key={t} className={t===tab?"current":""} onClick={()=>switchTab(t)}>{t==="章节目录"&&b.loreRev?"正式目录":t}</button>)}{mode!=="待审"&&<Icon title="搜索章节" on={find} action={()=>{setFind(!find);query("")}}><Search/></Icon>}</div>
  {find&&<input autoFocus className="sideSearch" value={search} onChange={e=>query(e.target.value)} placeholder="搜索章名或已读正文"/>}
  {mode==="待审"?<ReviewList review={review} go={turnReview}/>:<div className="chapters">
  <button className="volume" onClick={()=>toggleVol(!unfold)}>{unfold?<ChevronDown/>:<ChevronRight/>}{tab==="章节目录"?"第一卷":"我的书签"}<span>{found.length} 章</span></button>
  {unfold&&found.map(({c,index,id})=><button className={"chapter "+(b.pos===id?"selected":"")} key={id} onClick={()=>go(index)}>
    <span>{nth(index+1)}</span><b>{c.title}</b>{b.pos===id?<BookOpen/>:b.marks.includes(id)?<Bookmark/>:null}
  </button>)}
  {!found.length&&<div className="blank">{search?"没有匹配的章节":tab==="书签"?"点正文右侧的书签，留住喜欢的章节。":"从第一章开始。"}</div>}
  </div>}</div>
  <div className="sideBottom">
   <button className="newChapter" onClick={()=>start()}>{b.locked?<><Clapperboard/>创作沙盘</>:<><Plus/>新建章节</>}</button>
   <div><button onClick={()=>dialog("版本记录")}><History/>版本记录</button><button onClick={profile}><Settings2/>{b.loreRev?"设定档案":"作品设置"}</button></div>
  </div>
 </aside>
 <main>
 {err&&<div className="errorbar"><TriangleAlert/>{err}<button onClick={()=>void exportFull(b).catch(error)}>备份</button><button onClick={()=>void sync(b.id,true)}>重新同步</button></div>}
 {!focus&&<Icon title="展开目录" extra="expand" action={sideSwitch}><PanelLeftOpen/></Icon>}
 <div ref={reader} className="scroll" key={mode}>
 {mode==="待审"&&<ReviewReader review={review} go={turnReview} style={fontStyle} back={()=>changeMode("阅读")}/>}
 {mode==="阅读"&&ch&&<>
  <section className="chapterHead">{scene}<div className="headline"><div className="number">{nth(ix+1)}</div><h1>{ch.title}</h1><div className="stats">{size(ch.body).toLocaleString("zh-CN")} 字 <em>·</em> 约 {Math.max(1,Math.ceil(size(ch.body)/410))} 分钟</div></div></section>
  <article style={fontStyle}>{ch.body.split(/\n+/).map((p,i)=>p.trim()?<p key={i}>{p.trim()}</p>:null)}</article>
  <div className="pageFoot" style={{maxWidth:prefs.width}}>
   <span className="ornament">✦</span>
   <div className="row spread"><button className="plain" disabled={!ix} onClick={()=>go(ix-1)}><ChevronLeft/>上一章</button>
   {end&&b.pending&&<button className="plain" onClick={()=>mutate(v=>v.pending=false,()=>toast("本章已定稿"))}><Check/>定稿</button>}
   {end?(b.done?<span>全书完</span>:b.locked?<button className="plain" onClick={()=>switchTab("待审区")}>查看待审区</button>:<button className="primary" onClick={()=>start()}><Feather/>续写下一章</button>):<button className="primary" onClick={()=>go(ix+1)}>下一章<ChevronRight/></button>}</div>
  </div>
 </>}
 {mode==="阅读"&&!ch&&<div className="emptyBook">{scene}<Cover title={b.title}/><h1>{b.title}</h1><p>{b.idea||"翻开第一页，写下故事的开头。"}</p>{b.locked?<><span className="gate"><LockKeyhole/>{b.id} · 设定 V{b.loreRev} · 正文尚未启动</span><button className="primary" onClick={()=>changeMode("记忆库")}><LibraryBig/>查看设定</button></>:<button className="primary" onClick={()=>start()}><Feather/>写第一章</button>}</div>}
 {mode==="导演"&&<div className="desk director">
  <div className="deskTitle"><div><small>《{b.title}》　/　导演模式</small><h2>{activeDesk==="章节执笔"&&!b.locked?task+nth(at+1):activeDesk}</h2></div>
   <button className="plain" onClick={()=>switchTab("待审区")}><ScrollText/>待审区{pendingCount?" · "+pendingCount:""}</button>
  </div>
  <div className="dr-tabs">{([["创作沙盘",Clapperboard],["章节执笔",PenLine],["人物与伏笔",Brain]] as const).map(([name,Icon])=>{
   const tabName=String(name);return <button key={tabName} disabled={busy||saving} aria-pressed={activeDesk===tabName} onClick={()=>{showDesk(tabName);top()}}><Icon/>{tabName}</button>
  })}</div>
  {b.locked&&<div className="dr-status"><span className="row"><LockKeyhole/>执笔已锁定，仍可规划与审稿</span><button className="link" onClick={()=>changeMode("记忆库")}>核对设定</button></div>}
  {materials?.error&&<p role="alert" className="dr-warning">{materials.error}　<button className="link" onClick={()=>void sync(b.id,true)}>重新同步</button></p>}
  {activeDesk==="创作沙盘"&&<Workshop book={b} canon={materials?.entries??[]}onAI={ai.ready?ai.plain("plan",true):undefined} onSave={workshop=>annotate({workshop})} onWrite={planWrite} onCopy={s=>void copy(s)}/>}
  {activeDesk==="人物与伏笔"&&<Arcs key={b.id} b={b} busy={saving||busy} onSave={annotate}/>}
  {activeDesk==="章节执笔"&&b.locked&&<div className="card"><h3>等你确认再动笔</h3><p className="hint">可以在沙盘继续规划，或到待审区阅读和批注。需要开始写作时，请在连接栖页的 AI 对话（如 ChatGPT 或 Antigravity）中明确授权解锁本书。</p>
   <button className="plain" onClick={()=>showDesk("创作沙盘")}>回到沙盘</button></div>}
  {activeDesk==="章节执笔"&&!b.locked&&<>
  <div className="dr-status"><span className="row"><GitBranch/>{partial?"分批写作 · 只追加所选节拍":pendingCount?"已有待审稿，请先处理队列再提交主线":"沿用当前主线与定稿记忆"}</span><button className="link" onClick={()=>dialog("版本记录")}>试稿与版本{b.trials.length?" · "+b.trials.length:""}</button></div>
  <div className="card">
   <div className="row spread"><Choice items={ch?["续写","试写","改写"]:["续写","试写"]} v={task} change={s=>!busy&&setTask(s)}/><button className="link" onClick={profile}><SlidersHorizontal/>作品设置</button></div>
   <p className="hint">{task==="改写"?"已载入当前章，可直接修改。引句变化时请同步调整本章记忆。采用后旧章和后文仍保存在版本记录。":task==="试写"?"沿主线末尾另写一版，试稿的记忆单独保留。":b.pending?"提交下一章时，上一章会自动定稿。":"从主线末尾开始，提交后可在阅读页定稿。"}</p>
   <textarea className="direction" rows={3} disabled={busy} value={inst} onChange={e=>working(draft,e.target.value)} placeholder="说说你想看的变化。比如，让两人再晚一点相认，这一章只给一个线索。"/>
   <div className="row wrap spread"><div className="row"><select aria-label="指令范围" disabled={busy||task!=="续写"} value={task==="续写"?scope:"仅本次"} onChange={e=>working(draft,inst,e.target.value)}>{["仅本次","本线","全书"].map(s=><option key={s}>{s}</option>)}</select>
   {task==="续写"&&<button className="link" disabled={!inst.trim()||busy} onClick={()=>mutate(v=>v.orders.push({scope:scope==="仅本次"?"下一章":scope,note:inst.trim(),anchor:scope==="全书"?"":v.ids.at(-1)||""}),()=>{working(draft,"");toast("指令已保存")})}>{scope==="仅本次"?"存给下一章":"保存指令"}</button>}</div>
   <div className="row wrap"><button className="plain" disabled={!prepared} onClick={()=>dialog("交给 ChatGPT")}><Copy/>复制任务</button>
{busy?<button className="plain" onClick={ai.stop}>停止生成</button>:<><button className="primary" disabled={!prepared} onClick={()=>draft.body.trim()&&ai.ready&&!partial?dialog("重新生成"):void generate()}><Sparkles/>{partial?"续写本批":"AI 生成"}</button>
    {ai.ready&&!partial&&<button className="plain" disabled={!prepared} onClick={()=>void generateMany()}><WandSparkles/>生成 3 个候选</button>}</>}</div></div>
    {prepared?<Sources task={contextData}/>:!materials&&<p className="hint">正在同步本章设定…</p>}
    {ai.ready&&missing.length>0&&<p className="hint">{missing.length} 章定稿尚无章摘要，前情提要会改用记忆拼接。<button className="link" disabled={busy||saving} onClick={()=>void fillSummaries()}>补全章摘要</button></p>}
   {b.orders.length>0&&<details><summary>导演指令 · {b.orders.length}</summary>{b.orders.map((o,i)=><div className="item" key={i}><span>{o.scope}{o.scope==="下一章"&&o.anchor!==(b.ids.at(-1)||"")?"（已过期）":o.scope==="本线"&&o.anchor&&!b.ids.includes(o.anchor)?"（其他版本）":""}　{o.note}</span><Icon title="移除指令" action={()=>mutate(v=>v.orders.splice(i,1))}><X/></Icon></div>)}</details>}
  </div>
  <div className="card editor">
   <div className="row spread"><b>章节草稿</b><button className="link" disabled={busy} onClick={()=>{setPaste("");dialog("粘贴结果")}}><ClipboardPaste/>粘贴结果</button></div>
   <input disabled={busy} className="titleInput" placeholder="章名" value={draft.title} onChange={e=>working({...draft,title:e.target.value})}/>
    {candidates.length>0&&<div className="candidates">
     <div className="row spread"><b>候选稿 · {candidates.filter(c=>c.done).length}/{candidates.length}</b>{!busy&&<button className="link" onClick={()=>setCandidates([])}>收起</button>}</div>
     {candidates.map((c,i)=><details key={i} open={i===0}><summary>候选 {i+1}{c.title?"　"+c.title:""}{c.error?"　· "+c.error:c.done?"　· "+size(c.body)+" 字":"　· 生成中…"}</summary>
      <p className="previewBody">{c.body||c.text}</p>
      {c.done&&!c.error&&<button className="primary" disabled={busy} onClick={()=>void takeCandidate(c)}><Check/>采用此稿</button>}
     </details>)}
    </div>}
    <textarea ref={editor} disabled={busy} className="proseInput" value={busy&&live?(partial&&draft.body?draft.body+"\n\n"+live:live):draft.body} rows={12} onChange={e=>working({...draft,body:e.target.value})} placeholder={busy?"正在创作，请稍候…":"在这里直接写作，或粘贴生成的正文。段落之间用回车分隔。"}/>
{lint&&(lint.blocking.length+lint.warnings.length>0)&&<div className="dr-status lint" role="status"><TriangleAlert/><div>{[...lint.blocking,...lint.warnings].map(x=><p key={x}>{x}</p>)}</div></div>}
    {extractFailed&&!!draft.body.trim()&&<p className="dr-warning">本章记忆尚未抽取。<button className="link" disabled={busy} onClick={()=>void reextract()}>重新抽取记忆</button></p>}
    {summary&&<details><summary>本章摘要（用于后续前情提要）</summary><textarea rows={3} disabled={busy} value={summary} onChange={e=>working(draft,inst,scope,e.target.value.slice(0,1200))}/></details>}
    <Revise key={key} book={b} draft={draft} at={at} editor={editor} onChange={d=>working(d)} onCopy={s=>void copy(s)} onAI={onAI("revise")} busy={busy} seed={seed}/>
    {prepared&&!!draft.body.trim()&&<AuditPanel key={key+"review"} book={b} at={at} draft={draft} task={contextData} busy={busy} onCopy={s=>void copy(s)} onAI={onAI("audit",true)} editor={editor} store={key+"-audit"} onRevise={text=>setSeed(v=>({text,n:(v?.n??0)+1}))}/>}
<details><summary>本章记忆 · {draft.notes.length}</summary>{ai.ready&&!!draft.body.trim()&&<button className="link" disabled={busy} onClick={()=>void reextract()}>重新抽取记忆（替换下列条目）</button>}{draft.notes.map((n,i)=><div className="item" key={i}><span>{n.kind}　{n.key}　{n.value}<small>{draft.body.includes(n.quote)?"":"引句已改变，请核对　"}「{n.quote}」</small></span><Icon title="移除这项记忆" action={()=>working({...draft,notes:draft.notes.filter((_,j)=>j!==i)})}><X/></Icon></div>)}<p className="hint">定稿后可在记忆库中补充或修订。</p></details>
   {partial&&<p className="hint">完成分批写作后，请在沙盘里选择「整章」并保存，核对全文后再提交。</p>}
   <div className="row spread wrap"><small>{size(draft.body)} 字 · 当前标签页暂存</small>
   <button className="primary" disabled={busy||!draft.title.trim()||!draft.body.trim()||(task==="续写"&&(!prepared||partial||!!pendingCount))} onClick={submitDraft}>{task==="续写"?"提交并阅读":"保存试稿"}<ArrowRight/></button></div>
  </div>
  </>}
 </div>}
 {mode==="记忆库"&&!!b.loreRev&&<LorePanel b={b} key={b.id+"-"+b.loreRev}/>}
 {mode==="记忆库"&&!b.loreRev&&<div className="desk"><div className="deskTitle"><div><small>{b.title}　/　{b.read?"已读至"+nth(b.read):"尚未开始"}</small><h2>记忆库</h2></div><button className="primary" onClick={()=>openNote(-1,"",category==="全部"?"人物":category)}><Plus/>添加记忆</button></div>
 <div className="row spread wrap"><div className="searchField"><Search/><input placeholder="搜索人物、事件或原文" value={filter} onChange={e=>setFilter(e.target.value)}/></div><button className="link" onClick={()=>{showFuture(!future);selectCat("全部")}}>{future?<EyeOff/>:<Eye/>}{future?"隐藏计划":"查看幕后计划"}</button></div>
 <div className="filters">{["全部",...categories.filter(k=>future||k!=="计划")].map(k=><button key={k} className={category===k?"active":""} onClick={()=>selectCat(k)}>{k}</button>)}</div>
 <p className="hint">仅显示作者设定和已读、已定稿章节的记忆。{b.pending?"主线末章尚待定稿。":""}</p>
 {shown.map(n=><div key={n.id+"-"+n.j} className="card memory"><div className="row spread"><div className="row"><span className="tag">{n.kind}</span><b>{n.who?n.who+" · ":""}{n.key}</b>{n.stage&&<small>{n.stage}</small>}</div><Icon title="编辑记忆" action={()=>openNote(n.j,n.id)}><PenLine/></Icon></div><p>{n.value}</p>{n.id?<button className="source" onClick={()=>go(n.i)}>{nth(n.i+1)}　「{n.quote}」</button>:<small>作者设定</small>}</div>)}
 {!shown.length&&<div className="blank">这里还没有匹配的记忆。</div>}
 </div>}
 </div>
 {(mode==="阅读"&&ch||mode==="待审"&&review.current)&&<><div className="rail">
 {!focus&&<>{mode==="阅读"&&!b.locked&&<Icon title={isMarked?"移除书签":"添加书签"} on={isMarked} action={mark}><Bookmark fill={isMarked?"currentColor":"none"}/></Icon>}
 <Icon title="阅读设置" action={style} on={pop==="排版"}><span className="aa">Aa</span></Icon>
 <Icon title={night?"白昼模式":"夜间模式"} action={()=>update({color:night?"白昼":"夜间"})}>{night?<Sun/>:<Moon/>}</Icon><i/></>}
 <Icon title={focus?"退出专注":"专注阅读"} action={()=>{setPop("");setFocus(!focus)}}>{focus?<Minimize/>:<Maximize/>}</Icon></div>
 {pop==="排版"&&<><button className="popOutside" onClick={()=>setPop("")} aria-label="关闭阅读设置"/><div className="popover">
 <div className="row spread"><b>阅读设置</b><button className="link" onClick={()=>update(initPrefs)}>恢复默认</button></div>
 <Choice items={["白昼","暖纸","夜间"]} v={prefs.color} change={color=>update({color})}/>
 <div className="row spread"><span>字体</span><Choice items={["宋体","黑体"]} v={prefs.font} change={font=>update({font})}/></div>
 {(["size","spacing","width"] as const).map((k,i)=><label key={k} className="range">{["字号","行距","版心"][i]}<input type="range" min={[15,1.5,510][i]} max={[29,2.5,880][i]} step={[1,.05,10][i]} value={prefs[k]} onChange={e=>update({[k]:Number(e.target.value)})}/><span>{prefs[k]}</span></label>)}
 </div></>}
 </>}
 </main></div>

 {panel&&<div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setPanel("")}}><section role="dialog" aria-modal="true" aria-label={panel} className={"modal "+(["我的书架","试稿预览","历史正文"].includes(panel)?"wide":"")}>
 <div className="modalTop"><h3>{panel}</h3><Icon title="关闭" action={()=>setPanel("")}><X/></Icon></div>
 <div className="modalContent">
 {panel==="我的书架"&&<>
 <div className="row spread"><button className="primary" disabled={busy} onClick={newBook}><BookPlus/>新建作品</button><button className="plain" disabled={busy} onClick={()=>file.current?.click()}><Upload/>导入存档</button></div>
 <p className="hint">可导入 TXT、栖页备份或原项目的 JSON 记忆库。导入会另存副本，带独立设定的副本默认锁定执笔。旧版设定备份不含待审队列。</p>
 <div className="shelf">{shelf.map(c=><button key={c.id} disabled={busy} className={b.id===c.id?"shelfBook chosen":"shelfBook"} onClick={()=>void sync(c.id)}><Cover title={c.title}/><div><b>{c.title}</b><p>{c.genre||"未分类"}</p><small>{c.total} 章 {c.id==="demo"?"· 示例作品":c.loreRev?"· 设定 V"+c.loreRev:""}</small></div>{b.id===c.id&&<Check/>}</button>)}</div></>}
 {["新建作品","作品设置"].includes(panel)&&<form onSubmit={e=>{e.preventDefault();void store(form,()=>{if(panel==="新建作品")start();else setPanel("")})}}>
 <Field label="书名" v={form.title} required change={title=>setForm({...form,title})} hint="给故事起一个名字"/>
 <div className="pair"><Field label="题材" v={form.genre} change={genre=>setForm({...form,genre})} hint="如都市悬疑"/><Field label="叙事视角" v={form.voice} change={voice=>setForm({...form,voice})} hint="如第三人称限知"/></div>
 <Field label="故事设想" v={form.idea} change={idea=>setForm({...form,idea})} area={3} hint="想看怎样的故事？可以只写一句话。"/>
 <Field label="文风" v={form.style} change={style=>setForm({...form,style})} hint="语言习惯、节奏或喜欢的表达"/>
 <Field label="单章篇幅" v={form.length} change={length=>setForm({...form,length})} hint="默认约 1800 字"/>
 <Field label="必须保留或避免的内容" v={form.rules} change={rules=>setForm({...form,rules})} area={2} hint="如保留双主角，不写误会拖延"/>
 <div className="row spread">{panel==="作品设置"&&b.ids.length>0?<button type="button" className="link" onClick={()=>b.done?mutate(v=>v.done=false,()=>setPanel("")):confirmAction("完结本书")}>{b.done?"恢复连载":"标记完结"}</button>:<span/>}<button disabled={busy} type="submit" className="primary">{panel==="新建作品"?"创建并开始写作":"保存设置"}<ArrowRight/></button></div>
 </form>}
 {panel==="书房设置"&&<>
 <div className="account"><div className="user">栖</div><div><b>我的书房</b><small><LockKeyhole/>私人访问 · {status}</small></div></div>
 <button className="option" onClick={()=>dialog("AI 设置")}><Sparkles/>AI 设置<ChevronRight/></button>
 <button className="option" onClick={()=>dialog("使用指南")}><CircleHelp/>使用指南<ChevronRight/></button>
 <button className="option" onClick={()=>void sync(b.id,true).then(()=>setPanel(""))}><RefreshCw/>从书房同步最新版本</button>
 <h4>《{b.title}》</h4>
 <button className="option" onClick={()=>void exportFull(b).catch(error)}><Download/>导出完整备份（含计划与待审稿）</button>
 <button className="option" disabled={!ch} onClick={()=>download(b,true)}><FileText/>导出主线正文（TXT）</button>
 <button className="option" onClick={()=>file.current?.click()}><Upload/>导入作品</button></>}
 {panel==="使用指南"&&<div className="guide"><h4>先读，再决定</h4><p>切到阅读模式，点右侧书签收藏整章。下一章已有正文时直接翻页，末章可以续写。目录下的「新建章节」也能随时进入写作。</p>
 <h4>从沙盘到执笔</h4><p>在导演模式进入创作沙盘，逐步确认微卷、站位与信息差、时间轴和节拍。可以分批追加草稿，再选择整章并通读。独立待审稿需要你明确授权后才能转正。</p>
 <h4>修改与复核</h4><p>在章节执笔中选中正文，打开选段修稿，逐处核对差异。独立审稿可以复制到新的对话，也可以通过已配置的接口单独请求。模型意见供参考。人物与伏笔页可安排提醒、选定认可样文。</p>
 <h4>备份</h4><p>完整备份包含云端已保存的计划、定稿、版本和待审稿。未保存的本地草稿不在其中。</p>
 <h4>让故事换个方向</h4><p>在导演模式写下要求，选择手写、复制任务给 ChatGPT 或配置模型直连。草稿只在当前标签页暂存，提交后存入书房。续写会确认上个待采用章，试写和改写只进试稿。</p>
 <h4>记忆与版本</h4><p>记忆库里可以添加全书设定，或为已定稿章节补上原文引句。人物知道的事和读者知道的事请分开记录。采用试稿会把原主线收入版本记录，可恢复。</p>
 <p>示例作品可以独立试写。书架里的每本书各有自己的记忆。书房不会自动读取其他对话或文件库。</p></div>}
 {panel==="AI 设置"&&<AISettings ai={ai} done={()=>setPanel("")} toast={toast}/>}
 {panel==="重新生成"&&<><p>将发送当前手改稿和本次取材，生成结果会替换编辑区的草稿。接收地址为 {ai.cfg.proxy?"书房代理":ai.host&&!ai.cfg.key?ai.host.label||"插件配置的接口":ai.cfg.url}。</p><button className="primary" onClick={()=>{setPanel("");void generate()}}>生成新稿</button></>}
 {panel==="交给 ChatGPT"&&<>
 <p>把任务发到对话里，写好后用「粘贴结果」导入。任务包含选入的设定、近期正文、相关记忆、已批准的本章规划和当前草稿。</p>
 <button className="primary full" onClick={()=>void copy(context())}><Copy/>复制完整写作任务</button>
 <details><summary>预览任务内容</summary><textarea value={context()} readOnly rows={8}/></details>
 {!partial&&!draft.body.trim()&&!pendingCount&&<><h4>已连接栖页工具时</h4><p className="hint">也可以只复制下面的指令。让 ChatGPT 直接读取本书、写入书房。写完点击顶部云朵同步。</p>
 <button className="plain full" onClick={()=>void copy("请使用栖页工具 qiye_brief 读取《"+b.title+"》（id 为 "+b.id+"）第 "+(at+1)+" 章的写作上下文，"+task+"这一章。"+inst+" 按照材料写好正文和记忆后，用 qiye_draft 将它保存至同一本书，trial="+(task!=="续写")+"。只回复章名与正文。")}><Send/>复制书房联动指令</button></>}
 {b.rev===0&&<button className="link" onClick={()=>void store(b,()=>toast("示例已保存"))}>首次联动前，将示例存入书房</button>}
 </>}
 {panel==="粘贴结果"&&<><Field label="章节内容" area={10} v={paste} change={setPaste} hint="粘贴返回的 JSON，或首行写章名、换行粘贴正文。"/><p className="hint">{partial?"将新增片段追加到当前草稿，不影响主线。":"导入将替换当前编辑区的草稿，原主线保持不变。"}</p><button className="primary" onClick={()=>{try{importResult(paste);setPanel("")}catch(e){error(e)}}}>放入编辑区</button></>}
 {panel==="复制文本"&&<textarea readOnly autoFocus onFocus={e=>e.target.select()} rows={9} value={copyText}/>}
 {panel==="版本记录"&&<>
 <h4>当前主线 · {b.ids.length} 章</h4>
 <div className="item"><span>{b.done?"已完结":b.pending?"末章待采用":ch?"已定稿":"待开书"}</span>{b.pending&&<button className="plain" onClick={()=>mutate(v=>v.pending=false,()=>toast("末章已定稿"))}><Check/>末章定稿</button>}</div>
 <h4>独立试稿 · {b.trials.length}</h4>
 {b.trials.map((v,i)=><button className="option" key={i} onClick={()=>{setTrial(i);dialog("试稿预览")}}><GitBranch/>{nth(v.start+1)}　{v.name}<ChevronRight/></button>)}
 {!b.trials.length&&<p className="hint">在导演模式选择试写或改写，试稿会收在这里。</p>}
 <h4>历史主线 · {b.archives.length}</h4>
 {b.archives.map((v,i)=><button className="option" key={i} onClick={()=>{setArchive(i);dialog("历史正文")}}><History/>版本 {b.archives.length-i}　{v.ids.length} 章　{b.chapters[v.ids.at(-1)||""]?.title}<ChevronRight/></button>)}
 {!b.archives.length&&<p className="hint">采用试稿或恢复版本时，会在这里保留原来的主线。</p>}
 </>}
 {panel==="试稿预览"&&recent&&<>
 <div className="row spread"><button className="link" onClick={()=>confirmAction("移除试稿")}><Trash2/>删除试稿</button><button className="primary" onClick={()=>confirmAction("采用试稿")}>采用试稿</button></div>
 {recent.ids.slice(recent.start).map((id,j)=><div key={id}><h3>{nth(recent.start+j+1)}　{b.chapters[id].title}</h3><p className="previewBody">{b.chapters[id].body}</p><button className="plain" onClick={()=>void copy(JSON.stringify(b.chapters[id]))}><Copy/>复制此稿</button></div>)}
 </>}
 {panel==="历史正文"&&old&&<>
 <button className="primary" onClick={()=>confirmAction("恢复版本")}><RotateCcw/>恢复这个版本</button>
 {old.ids.map((id,j)=><details key={id}><summary>{nth(j+1)}　{b.chapters[id].title}</summary><p className="previewBody">{b.chapters[id].body}</p></details>)}
 </>}
 {panel==="请确认"&&<>
 <h4>{confirmOp}</h4><p>{confirmOp==="采用试稿"?"主线将从"+nth(recent.start+1)+"改为试稿。原主线及后文会归入历史版本，不自动拼接后文。":confirmOp==="恢复版本"?"将恢复这条主线的章节及其记忆。现有主线也会保留。":confirmOp==="移除试稿"?"该试稿将从列表移除，不能在版本记录里恢复。":"末章会自动定稿。之后如需续写，请在作品设置恢复连载。"}</p>
 {confirmOp==="完结本书"&&<p className="hint">请先在记忆库核对尚未兑现的伏笔，确认是否保留开放结尾。</p>}
 <div className="row spread"><button className="plain" onClick={()=>setPanel("")}>取消</button><button className="primary" onClick={confirmNow}>确认{confirmOp}</button></div>
 </>}
 {["添加记忆","编辑记忆"].includes(panel)&&<>
 <div className="pair"><label className="field">类别<select value={note.kind} onChange={e=>{setNote({...note,kind:e.target.value});if(e.target.value==="计划")setSource("")}}>{categories.filter(k=>edit<0||!source||k!=="计划").map(k=><option key={k}>{k}</option>)}</select></label>
 <label className="field">来源<select value={source} disabled={edit>=0||note.kind==="计划"} onChange={e=>setSource(e.target.value)}><option value="">作者设定</option>{b.ids.slice(0,Math.min(b.read,b.ids.length-(b.pending?1:0))).map((id,i)=><option key={id} value={id}>{nth(i+1)}　{b.chapters[id].title}</option>)}</select></label></div>
 <Field label="名称" v={note.key} change={key=>setNote({...note,key})} hint="同一条伏笔请沿用原名"/>
 {note.kind==="认知"&&<Field label="知情人" v={note.who||""} change={who=>setNote({...note,who})} hint="人物名或读者"/>}
 {note.kind==="伏笔"&&<label className="field">进展<select value={note.stage} onChange={e=>setNote({...note,stage:e.target.value})}>{stages.map(k=><option key={k}>{k}</option>)}</select></label>}
 <Field label="内容" v={note.value} area={3} change={value=>setNote({...note,value})}/>
 {source?<><Field label="原文依据" v={note.quote} change={quote=>setNote({...note,quote})} hint="摘录本章中能佐证此事的原句"/><details><summary>查看对应章节</summary><p className="previewBody">{b.chapters[source].body}</p></details></>:<p className="hint">作者设定随全书生效。已经发生的事建议选择来源章节，计划不会作为事实。</p>}
 <div className="row spread">{edit>=0?<button className="link" onClick={()=>saveNote(true)}><Trash2/>删除</button>:<span/>}<button className="primary" onClick={()=>saveNote()}>保存记忆</button></div>
 </>}
 </div></section></div>}
 {msg&&<div className="toast" role="status">{msg}</div>}
 </div>
}
