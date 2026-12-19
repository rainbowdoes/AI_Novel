import type {Note} from "./story";

// Model output is messy: reasoning tags, code fences, prose around the JSON,
// raw line breaks inside strings, trailing commas. Recover what we can and
// tell the author what was repaired instead of failing the whole chapter.

/** Remove reasoning blocks and wrapping fences that some providers emit. */
export function stripWrapper(raw:string){
  return raw.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi,"").replace(/^[\s\S]*?<\/think(?:ing)?>/i,"")
    .trim().replace(/^```[a-z]*\s*\n?/i,"").replace(/\n?```\s*$/,"").trim();
}

/** Escape control characters that appear raw inside JSON strings and drop trailing commas. */
export function repairJson(s:string){
  let out="",inStr=false,esc=false;
  for(const ch of s){
    if(inStr){
      if(esc){out+=ch;esc=false;continue}
      if(ch==="\\"){out+=ch;esc=true;continue}
      if(ch==='"'){inStr=false;out+=ch;continue}
      if(ch==="\n"){out+="\\n";continue}
      if(ch==="\r")continue;
      if(ch==="\t"){out+="\\t";continue}
      out+=ch;continue;
    }
    if(ch==='"')inStr=true;
    out+=ch;
  }
  return out.replace(/,\s*([}\]])/g,"$1");
}

/** Find the outermost balanced {...} object in free text. */
export function outerObject(s:string){
  const start=s.indexOf("{");
  if(start<0)return "";
  let depth=0,inStr=false,esc=false;
  for(let i=start;i<s.length;i++){
    const ch=s[i];
    if(inStr){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch==='"')inStr=false;continue}
    if(ch==='"')inStr=true;
    else if(ch==="{")depth++;
    else if(ch==="}"&&--depth===0)return s.slice(start,i+1);
  }
  return s.slice(start);
}

/** Parse a JSON object from model output, trying progressively looser repairs. */
export function looseJson(raw:string):Record<string,unknown>|null{
  const text=stripWrapper(raw);
  const candidates=[text,outerObject(text)].filter(Boolean);
  for(const c of candidates){
    for(const attempt of [c,repairJson(c)]){
      try{const v=JSON.parse(attempt);if(v&&typeof v==="object"&&!Array.isArray(v))return v}catch{/* try next */}
    }
  }
  return null;
}

// Quotes: normalize punctuation and whitespace, then fall back to the most
// similar sentence. Anything still unmatched is dropped and reported.
const FOLD:Record<string,string>={"“":'"',"”":'"',"„":'"',"「":'"',"」":'"',"『":'"',"』":'"',"‘":"'","’":"'",",":"，",".":"。","!":"！","?":"？",":":"：",";":"；","(":"（",")":"）","…":"…","—":"—"};
function folded(s:string){
  const chars:string[]=[],map:number[]=[];
  let i=0;
  for(const ch of s){
    if(!/\s/.test(ch)){chars.push(FOLD[ch]??ch);map.push(i)}
    i+=ch.length;
  }
  return {text:chars.join(""),map};
}
const bigrams=(s:string)=>{const out=new Set<string>();for(let i=1;i<s.length;i++)out.add(s.slice(i-1,i+1));return out};
function dice(a:string,b:string){
  const x=bigrams(a),y=bigrams(b);
  if(!x.size||!y.size)return 0;
  let n=0;for(const t of x)if(y.has(t))n++;
  return 2*n/(x.size+y.size);
}
/** Locate a quote in the body; returns the exact body substring or "" when not found. */
export function locateQuote(body:string,quote:string){
  const q=quote.trim();
  if(!q)return "";
  if(body.includes(q))return q;
  const B=folded(body),Q=folded(q);
  if(Q.text){
    const at=B.text.indexOf(Q.text);
    if(at>=0){
      const start=B.map[at],endChar=B.map[at+Q.text.length-1];
      return body.slice(start,endChar+Array.from(body.slice(endChar))[0].length);
    }
  }
  let best="",score=0;
  for(const m of body.matchAll(/[^。！？!?\n]+[。！？!?…”」]*/g)){
    const s=m[0].trim();
    if(s.length<4)continue;
    const d=dice(folded(s).text,Q.text);
    if(d>score){score=d;best=s}
  }
  return score>=0.55?best.slice(0,120):"";
}

export type Repair={notes:Note[];fixed:number;dropped:{note:Note;reason:string}[]};
/** Repair or drop notes so a chapter can be imported; the author sees the report. */
export function repairNotes(body:string,notes:unknown[]):Repair{
  const out:Note[]=[],dropped:Repair["dropped"]=[];let fixed=0;
  const kinds=["事件","人物","关系","状态","认知","伏笔"],stages=["埋设","推进","延后","部分兑现","兑现"];
  for(const raw of notes){
    const n=(raw&&typeof raw==="object"?raw:{}) as Partial<Note>;
    const note:Note={kind:String(n.kind??"").trim(),key:String(n.key??"").trim(),value:String(n.value??"").trim(),quote:String(n.quote??"").trim(),
      ...(n.who?{who:String(n.who).trim()}:{}),...(n.stage?{stage:String(n.stage).trim()}:{})};
    if(!kinds.includes(note.kind)||!note.key||!note.value){dropped.push({note,reason:"类别、名称或内容不完整"});continue}
    if(note.kind==="认知"&&!note.who){dropped.push({note,reason:"认知缺少知情人"});continue}
    if(note.kind==="伏笔"&&!stages.includes(note.stage||"")){dropped.push({note,reason:"伏笔缺少有效进度"});continue}
    if(note.kind!=="认知")delete note.who;
    if(note.kind!=="伏笔")delete note.stage;
    const found=locateQuote(body,note.quote);
    if(!found){dropped.push({note,reason:"引句在正文中找不到"});continue}
    if(found!==note.quote){fixed++;note.quote=found}
    out.push(note);
  }
  return {notes:out,fixed,dropped};
}
export function repairReport(r:Repair){
  const parts:string[]=[];
  if(r.fixed)parts.push("自动校正 "+r.fixed+" 条引句");
  if(r.dropped.length)parts.push("舍弃 "+r.dropped.length+" 条记忆（"+r.dropped.slice(0,3).map(d=>d.note.key+"："+d.reason).join("；")+(r.dropped.length>3?"…":"")+"）");
  return parts.join("，");
}
