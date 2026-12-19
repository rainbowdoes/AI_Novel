import type {Book,Chapter,Note} from "./story";
import type {Lore} from "../db/lore";
import {writer} from "./prompts";

export type ContextOptions = {
  canon?: Lore[];
  draft?: Chapter;
  plan?: string;
  pending?: (Chapter & {chapterNo:number; snapshot:Record<string,unknown>})[];
  styleSamples?: string[];
  /** Budget multiplier for the model's context window (see lib/ai tierScale). */
  scale?: number;
  /** "json" asks for title/body/notes in one reply; "prose" asks for text only (two-step flow). */
  output?: "json"|"prose";
  /** Author reminders (e.g. planned hooks), placed before the request. */
  reminders?: string;
  /** Extra delivery rules (e.g. partial beat batches), placed before the output format. */
  delivery?: string;
};
export type WritingContext = {prompt:string; system:string; user:string; sources:string[]; warnings:string[]; tokens:number};
type Source = Chapter & {no:number; provisional:boolean; id?:string; summary?:string; snapshot?:Record<string,unknown>};
type Memory = {note:Note; no:number; provisional:boolean};
type Candidate = {label:string; text:string; score:number; order?:number};
const chapter = (n:number) => "第"+n+"章";
const nameOf = (c:{provisional:boolean; no:number}) => (c.provisional?"待审衔接":"定稿")+chapter(c.no);
const clip = (s:string,n:number) => s.length<=n?s:s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/,"")+"…";
/** Rough token estimate: CJK ≈ 0.75 token per char, other text ≈ 0.3. */
export function estimateTokens(s:string){
  const cjk=(s.match(/[\u3400-\u9fff\uff00-\uffef\u3000-\u303f]/g)??[]).length;
  return Math.ceil(cjk*0.75+(s.length-cjk)*0.3);
}

// High-frequency pairs carry no topical signal in Chinese prose.
const STOP=new Set(("他的 她的 它的 自己 一个 没有 这个 那个 知道 什么 已经 还是 他们 她们 我们 你们 可以 怎么 起来 继续 时候 一下 看着 出来 不是 就是 这样 那样 因为 所以 但是 如果 然后 只是 还有 不会 一样 这里 那里 现在 时间 一点 一些 有点 东西 地方 觉得 看到 听到 说话 回来 过去 下来 上去 之后 之前 以后 以前 不过 而且 虽然 可能 应该 需要 开始 一直 终于 突然 似乎 好像 立刻 马上 慢慢 轻轻 那么 这么 怎样 为什 么的 了一 着一 的人 的时 是一 在一 有一 不知 一声 一眼 一次 一会 本章 章节 要求 让他 让她").split(" "));
const pairsOf=(text:string)=>{
  const out=new Set<string>();
  for(const word of text.toLowerCase().match(/[\u3400-\u9fff]+/g)??[]){
    for(let i=1;i<word.length;i++){const p=word.slice(i-1,i+1);if(!STOP.has(p))out.add(p)}
  }
  return out;
};

/** Document frequency over all candidate material, so rare pairs (names, objects) outweigh common ones. */
function idfOf(corpus:string[]){
  const df=new Map<string,number>();
  for(const doc of corpus)for(const p of pairsOf(doc))df.set(p,(df.get(p)??0)+1);
  const n=Math.max(1,corpus.length),max=Math.log(1+n);
  return (p:string)=>0.3+1.2*Math.log(1+n/(1+(df.get(p)??0)))/max;
}

// ID matches are token-based: P01 must not activate P010. For Chinese prose,
// use overlapping pairs weighted by rarity plus full names, so no external
// service sees the book.
function searchFor(text:string,lore:Lore[],idf:(p:string)=>number){
  const query=text.toLowerCase();
  const ids=new Set(query.match(/[a-z0-9_]+(?:-[a-z0-9_]+)*/g));
  function exact(label:string) {
    const q=label.trim().toLowerCase();
    return !!q && (/^[a-z0-9_-]+$/.test(q)?ids.has(q):q.length>1&&query.includes(q));
  }
  const expanded=new Set<string>();
  for(const x of lore){
    const names=[x.key,x.name,...x.aliases];
    if(names.some(exact))for(const n of names)expanded.add(n.toLowerCase());
  }
  const terms=pairsOf([query,...expanded].join(" "));
  return (labels:string[],value:string)=>{
    const idMatch=labels.some(exact)?70:labels.some(k=>expanded.has(k.toLowerCase()))?58:0;
    let matches=0,weight=0;
    const found=new Set<string>();
    const v=value.toLowerCase();
    for(let i=1;i<v.length&&matches<6;i++){
      const t=v.slice(i-1,i+1);
      if(terms.has(t)&&!found.has(t)){found.add(t);matches++;weight+=idf(t)}
    }
    return idMatch+Math.round(weight*6);
  };
}

function previous(b:Book,at:number,pending:ContextOptions["pending"]):Source[]{
  if(!Number.isSafeInteger(at)||at<0)throw Error("请检查目标章号");
  const rows:Source[]=b.ids.slice(0,at).map((id,i)=>({
    ...b.chapters[id],no:i+1,id,provisional:b.pending&&i===b.ids.length-1
  }));
  if(at<=rows.length)return rows;
  const missing=()=>Error("请先补齐目标章之前的连续待审稿");
  if(b.pending)throw missing();
  for(const c of pending??[]){
    if(c.chapterNo>at)break;
    if(c.chapterNo!==rows.length+1)throw missing();
    rows.push({...c,no:c.chapterNo,provisional:true});
  }
  if(rows.length!==at)throw missing();
  return rows;
}

function memories(rows:Source[]){
  const latest=new Map<string,Memory>(),events:Memory[]=[];
  const snapshots=new Map<boolean,Memory>();
  for(const c of rows){
    const {no,provisional}=c;
    for(const note of c.notes){
      if(note.kind==="计划")continue;
      const m={note,no,provisional};
      if(note.kind==="状态"&&/^S\d+$/.test(note.key)){
        snapshots.set(provisional,m);
      }else if(note.kind==="事件")events.push(m);
      else latest.set(JSON.stringify([note.kind,note.key,note.who||""]),m);
    }
    if(c.snapshot){
      snapshots.set(provisional,{no,provisional,note:{
        kind:"状态",key:"S"+String(no).padStart(2,"0"),value:JSON.stringify(c.snapshot),quote:""
      }});
    }
  }
  return {snapshots,records:[...latest.values(),...events]};
}

/**
 * Layered recap of chapters older than the verbatim tail: recent summaries in
 * full, older ones folded into ten-chapter volumes so chapter 50 still knows
 * what happened in chapters 10–40.
 */
export function recap(b:Book,rows:Source[],keepTail:number,limit:number){
  const older=rows.slice(0,Math.max(0,rows.length-keepTail));
  const items=older.map(r=>({no:r.no,text:(r.id&&b.summaries?.[r.id]||r.summary||"").trim()})).filter(x=>x.text);
  if(!items.length)return {text:"",count:0,folded:false};
  const lines:string[]=[];let used=0,folded=false;
  const full:typeof items=[];
  for(let i=items.length-1;i>=0;i--){
    const line=chapter(items[i].no)+"："+clip(items[i].text,220);
    if(used+line.length>limit*0.6)break;
    full.unshift(items[i]);used+=line.length+1;
  }
  const rest=items.slice(0,items.length-full.length);
  if(rest.length){
    folded=true;
    const groups=new Map<number,typeof items>();
    for(const x of rest){const g=Math.floor((x.no-1)/10);groups.set(g,[...(groups.get(g)??[]),x])}
    const room=Math.max(80,Math.floor((limit-used)/Math.max(1,groups.size)));
    for(const [g,xs] of groups){
      lines.push("第"+(g*10+1)+"–"+(g*10+10)+"章："+clip(xs.map(x=>x.text.replace(/[。！？]?$/,"")).join("；"),room));
    }
  }
  for(const x of full)lines.push(chapter(x.no)+"："+clip(x.text,220));
  return {text:lines.join("\n"),count:items.length,folded};
}

/** 'at' is a zero-based cutoff. Build a prompt without mutating the work or
 * carrying unapproved lore, trials, archives or later chapters across it. */
export function buildContext(b:Book,at:number,instruction:string,mode:string,opt:ContextOptions={}):WritingContext{
  const rows=previous(b,at,opt.pending), tip=rows.at(-1);
  const scale=Math.min(4,Math.max(0.3,opt.scale??1));
  const budget=(n:number)=>Math.round(n*scale);
  const sources:string[]=[],warnings:string[]=[],sections:string[]=[];
  const ids=new Set(b.ids.slice(0,at));
  const orders=b.orders.filter(o=>o.scope==="全书"||(o.scope==="本线"
    ?!o.anchor||ids.has(o.anchor)
    :at<=b.ids.length&&o.anchor===(b.ids[at-1]??"")));
  const plan=opt.plan?.trim();
  const draft=opt.draft?.body.trim()?opt.draft:undefined;
  const original=at<b.ids.length?b.chapters[b.ids[at]]:undefined;
  const lore=(opt.canon??[]).filter(x=>x.scope==="canon"&&x.kind!=="计划");
  if(b.loreRev&&!lore.length)warnings.push("尚未载入独立设定库，请同步后核对本章规则。");
  const {snapshots,records}=memories(rows);
  const loreText=(x:Lore)=>Object.entries(x.fields).map(([k,v])=>k+"｜"+v).join("\n");
  const idf=idfOf([...lore.map(x=>x.name+" "+loreText(x)),...b.extra.map(x=>x.value),...records.map(m=>m.note.value)]);
  const target=searchFor([instruction,plan,orders.map(o=>o.note).join(" ")].join("\n"),lore,idf);
  const near=searchFor([tip?.body.slice(-1300),(draft??original)?.body.slice(-1500),b.voice,b.idea.slice(0,500)].join("\n"),lore,idf);
  const score=(labels:string[],text:string)=>{
    const requested=target(labels,text);
    return (requested?120+requested*4:0)+near(labels,text);
  };
  const due=rows.filter(r=>r.provisional);
  if(due.length)sources.push("暂态衔接 · "+due.map(c=>chapter(c.no)).join("、")+"（尚未定稿）");
  if(orders.length)sources.push("导演指令 · "+orders.length+" 条");

  // Allocate independent character budgets. A long list of events cannot evict
  // a character's knowledge, a live hook or the current scene snapshot.
  function select(title:string,items:Candidate[],limit:number,perItem:number,max:number,important=false){
    if(!items.length)return;
    const lines:string[]=[],labels:string[]=[];
    let used=0,short=false;
    items.sort((a,b)=>b.score-a.score||(b.order??0)-(a.order??0));
    const cap=Math.max(1,Math.round(max*Math.sqrt(scale)));
    for(const item of items){
      if(lines.length>=cap||limit-used<80)break;
      const line=clip(item.text,Math.min(limit-used,perItem));
      if(line.length<item.text.length)short=true;
      lines.push(line);labels.push(clip(item.label,42));used+=line.length+1;
    }
    if(!lines.length)return;
    const count=labels.length===items.length?labels.length:labels.length+"/"+items.length;
    sources.push(title+" · "+count+" 条 · "+labels.slice(0,6).join("、")+(labels.length>6?"…":""));
    sections.push("【"+title+"】\n"+lines.join("\n"));
    if(short||important&&lines.length<items.length)warnings.push(title+"有节选，写作前可对照记忆库核实。");
  }
  // Author constraints are never truncated or dropped: they bind every chapter.
  const constraints=lore.filter(x=>x.kind==="创作约束");
  if(constraints.length){
    const text=constraints.map(x=>"〔创作约束·"+x.key+" "+x.name+"〕\n"+loreText(x)).join("\n");
    sources.push("创作约束 · "+constraints.length+" 条（全文）");
    sections.push("【创作约束，必须遵守】\n"+text);
    if(text.length>budget(6000))warnings.push("创作约束共 "+text.length+" 字，超出建议长度。请在记忆库精简，以免挤占正文材料。");
  }
  const rules:Candidate[]=[],details:Candidate[]=[];
  for(const x of lore){
    if(x.kind==="创作约束")continue;
    const labels=[x.key,x.name,...x.aliases];
    const text=loreText(x);
    const weight=score(labels,text);
    const core=x.kind==="规则";
    if(!core&&!weight)continue;
    const label=x.key+" "+x.name;
    (core?rules:details).push({
      label,text:"〔"+x.kind+"·"+label+(x.aliases.length?"，别名 "+x.aliases.join("、"):"")+"〕\n"+text,
      score:weight
    });
  }
  for(const x of b.extra){
    if(x.kind==="计划")continue;
    details.push({label:x.key,text:[x.kind,x.key,x.who,x.stage,x.value].filter(Boolean).join(" · "),
      score:score([x.key,x.who||""],x.value)});
  }
  select("世界规则",rules,budget(3000),2200,16,true);
  select("本章设定",details,budget(4000),1300,18);

  const story=recap(b,rows,2,budget(2400));
  if(story.text){
    sources.push("前情提要 · "+story.count+" 章摘要"+(story.folded?"（早期按卷折叠）":""));
    sections.push("【前情提要，仅定稿与已标注的待审稿】\n"+story.text);
  }
  for(const m of snapshots.values()){
    const label=nameOf(m)+" · "+m.note.key;
    sources.push("最新快照 · "+label);
    const value=clip(m.note.value,budget(2600));
    if(value!==m.note.value)warnings.push(label+" 的快照过长，已节选。请核实缺失字段。");
    sections.push("【"+label+" 快照】\n"+value);
  }
  const state:Candidate[]=[],knowledge:Candidate[]=[],events:Candidate[]=[],hooks:Candidate[]=[];
  for(const m of records){
    const n=m.note;
    const relevance=score([n.key,n.who||""],n.value+" "+n.quote.slice(0,100));
    const age=at-m.no;
    if(n.kind==="事件"&&age>=6&&!relevance)continue;
    if(n.kind==="伏笔"&&n.stage==="兑现"&&age>=2&&!relevance)continue;
    const label=[n.who,n.key].filter(Boolean).join("·");
    const line=[nameOf(m),n.kind,label,n.stage,n.value].filter(Boolean).join(" · ");
    const group=n.kind==="事件"?events:n.kind==="认知"?knowledge:n.kind==="伏笔"?hooks:state;
    group.push({label,text:line,order:m.no,score:relevance+Math.max(0,6-age)*2+
      (n.kind==="伏笔"&&n.stage!=="兑现"?20:0)});
  }
  select("人物、关系与状态",state,budget(2000),480,20);
  select("人物认知与误信",knowledge,budget(1750),450,18);
  select("相关事件",events,budget(1650),440,16);
  select("伏笔进度",hooks,budget(1350),400,14);
  if(opt.styleSamples?.length){
    const samples=opt.styleSamples.filter(s=>s.trim()).slice(0,3);
    if(samples.length){
      sources.push("认可样文 · "+samples.length+" 段");
      sections.push("【认可样文，仅参考节奏、措辞与声音，不继承其中情节】\n"+samples.map(s=>clip(s,600)).join("\n"));
    }
  }
  if(rows.length){
    const recent=rows.slice(-2);
    sources.push("最近正文 · "+recent.map(nameOf).join("、"));
    for(const c of recent){
      const n=budget(c===tip?4800:2200);
      sections.push("【"+nameOf(c)+"《"+c.title+"》"+(c.body.length>n?"末段":"")+"】\n"+c.body.slice(-n));
    }
  }
  if(plan){
    sources.push("本章已批准沙盘 · 仅供创作");
    sections.push("【本章已批准的沙盘与分批要求】\n"+plan+"\n"+writer.planNote);
  }
  if(draft||original){
    const work=(draft??original)!;
    const label=draft?"当前编辑稿":"改写对象";
    sources.push(label+" · "+chapter(at+1));
    sections.push("【"+label+" · 以此为底稿，保留未要求修改的内容；不承接后文】\n"+work.title+"\n"+work.body);
  }
  // Stable material first, so providers with prefix caching can reuse it.
  const system=[
    writer.role,
    "《"+b.title+"》 "+b.genre+" "+b.idea,
    "视角 "+(b.voice||"沿用原文")+"，篇幅 "+(b.length||"约 1800 字")+"，笔调 "+b.style+"，创作边界 "+b.rules,
    writer.canon
  ].join("\n\n");
  const prose=opt.output==="prose";
  const user=[
    "任务 · "+mode+" "+chapter(at+1)+"。仅交付本章"+(plan?"本批获准的内容":"")+"。",
    ...sections,
    orders.length?"【有效导演指令】\n"+orders.map(o=>o.note).join("\n"):"",
    opt.reminders?"【伏笔提醒】\n"+writer.hooksNote+"\n"+opt.reminders:"",
    instruction?"【本次要求】\n"+instruction:"",
    opt.delivery??"",
    prose?(opt.delivery?writer.partialProse:writer.prose):writer.json
  ].filter(Boolean).join("\n\n");
  const prompt=system+"\n\n"+user;
  const tokens=estimateTokens(prompt);
  sources.push("估算 · 约 "+tokens.toLocaleString("zh-CN")+" tokens");
  return {prompt,system,user,sources,warnings,tokens};
}

/** Facts-only material for planning a chapter: recap, snapshot, knowledge and hooks. */
export function planningFacts(b:Book,at:number,canon:Lore[]=[],scale=1){
  const ctx=buildContext(b,Math.min(at,b.ids.length-Number(b.pending)),"",'规划',{canon,scale:scale*0.6});
  const keep=/^【(前情提要|定稿第\d+章 · S\d+ 快照|人物认知与误信|伏笔进度|人物、关系与状态|相关事件|世界规则|创作约束)/;
  return ctx.user.split("\n\n").filter(s=>keep.test(s)).join("\n\n");
}
