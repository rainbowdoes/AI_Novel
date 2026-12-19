import {z} from "zod";
import {bookBase, validate, notesFor, check, type Book} from "../lib/story";

const token=z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const part=z.string().trim().min(1).max(120);
const entry=z.strictObject({
 key:token,scope:z.enum(["canon","plan"]),kind:z.enum(["角色","能力","地点","机构","规则","创作约束","计划"]),
 name:part, aliases:z.array(part).max(40),fields:z.record(part,z.string().min(1).max(10000))
}).refine(x=>(x.scope==="plan")===(x.kind==="计划") && Object.keys(x.fields).length>0 && JSON.stringify(x).length<=18000);
export type Lore= z.infer<typeof entry>;
const profile=z.strictObject({title:part,genre:part,idea:z.string().max(3000),style:z.string().max(3000),voice:z.string().max(500),length:z.string().max(250),rules:z.string().max(5000)});
const base={id:token,requestId:token,rev:z.number().int().min(0),loreRev:z.number().int().min(0)};
const init=z.strictObject({...base,profile,entries:z.array(entry).min(1).max(60)});
const commit=z.strictObject({...base,entries:z.array(entry).max(60),profile:profile.optional(),gate:z.enum(["lock","unlock"]).optional()});
const query=z.strictObject({id:token,scope:z.enum(["canon","plan","facts","status"]).default("canon"),
 key:token.optional(),keys:z.array(token).max(40).optional(),kind:part.optional(),name:part.optional(),
 offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(60).default(12),indexOnly:z.boolean().optional()});
export const sortEntries=(xs:Lore[])=>[...xs].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
export function canon(x:unknown):string {
 if(Array.isArray(x))return "["+x.map(canon).join(",")+"]";
 if(x && typeof x==="object")return "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+canon((x as Record<string,unknown>)[k])).join(",")+"}";
 return JSON.stringify(x)
}
export async function digest(x:unknown) {
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canon(x)));
 return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("")
}
export function profileFor(b:Book){const {title,genre,idea,style,voice,length,rules}=b;return {title,genre,idea,style,voice,length,rules}}
type Head={loreRev:number,locked:number,digest:string};
type RecordRow=Omit<Lore,"fields"|"aliases">&{fields:string,aliases:string};
function decode(r:RecordRow):Lore{return {...r,aliases:JSON.parse(r.aliases),fields:JSON.parse(r.fields)}}
export function pagesFor(db:D1Database,owner:string,b:Book){
 const raw=JSON.stringify(b);
 check(raw.length<9500000,"本书存档较大，请先导出并分卷保存");
 const chunks:D1PreparedStatement[]=[];
 for(let k=0;k<raw.length;){
  let end=k+150000;
  if(/[\uD800-\uDBFF]/.test(raw.charAt(end-1)))end--;
  chunks.push(db.prepare("INSERT INTO pages(owner,book,part,data) VALUES(?,?,?,?)").bind(owner,b.id,chunks.length,raw.slice(k,end)));k=end
 }
 // Keep the lightweight reading row in step with every archive write.
 chunks.push(db.prepare("INSERT INTO reading_state(owner,book,pos,read,marks,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(owner,book) DO UPDATE SET pos=excluded.pos,read=excluded.read,marks=excluded.marks,updated=excluded.updated")
  .bind(owner,b.id,b.pos,b.read,JSON.stringify(b.marks),Date.now()));
 return chunks
}
export type ReadingRow={pos:string,read:number,marks:string};
/** Apply the separately stored reading position; invalid values are ignored, never trusted. */
export function overlayReading(b:Book|null,row:ReadingRow|undefined|null){
 if(!b||!row)return b;
 if(row.pos===""||b.ids.includes(row.pos))b.pos=row.pos;
 if(Number.isInteger(row.read)&&row.read>=0)b.read=Math.min(row.read,b.ids.length);
 try{const marks=JSON.parse(row.marks);if(Array.isArray(marks))b.marks=marks.filter((m:unknown)=>typeof m==="string"&&Object.hasOwn(b.chapters,m))}catch{/* keep archived marks */}
 return b;
}
export const readingQuery=(db:D1Database,owner:string,id:string)=>db.prepare("SELECT pos,read,marks FROM reading_state WHERE owner=? AND book=?").bind(owner,id);
/** Run reads plus the reading row; tolerate a database where migration 0003 has not been applied yet. */
export async function withReading(db:D1Database,owner:string,id:string,reads:D1PreparedStatement[]){
 try{
  const out=await db.batch([...reads,readingQuery(db,owner,id)]);
  return {rows:out.slice(0,-1),reading:out[out.length-1].results[0] as ReadingRow|undefined};
 }catch(e){
  if(!/no such table: reading_state/.test(String((e as Error)?.message??e)))throw e;
  return {rows:await db.batch(reads),reading:undefined};
 }
}
export async function getState(db:D1Database,owner:string,id:string){
 check(owner,"未登录");
 const {rows:[a,b,h],reading}=await withReading(db,owner,id,[
 db.prepare("SELECT rev FROM books WHERE owner=? AND id=?").bind(owner,id),
 db.prepare("SELECT data FROM pages WHERE owner=? AND book=? ORDER BY part").bind(owner,id),
  db.prepare("SELECT loreRev,locked,digest FROM lore_heads WHERE owner=? AND book=?").bind(owner,id)]);
 const book:Book|null=overlayReading(b.results.length?JSON.parse((b.results as {data:string}[]).map(r=>r.data).join("")):null,reading);
 const head=h.results[0] as Head|undefined;
 check((a.results[0] as {rev?:number}|undefined)?.rev===book?.rev && (!head||book?.loreRev===head.loreRev&&book?.locked===!!head.locked),"版本冲突");
 return {book,head}
}
export async function readEntries(db:D1Database,owner:string,id:string,scope?:string,key?:string){
 const clauses=[owner,id];if(scope)clauses.push(scope);if(key)clauses.push(key);
 const rows=await db.prepare("SELECT key,scope,kind,name,aliases,fields FROM lore_entries WHERE owner=? AND book=?"+(scope?" AND scope=?":"")+(key?" AND key=?":"")+" ORDER BY key").bind(...clauses).all<RecordRow>();
 return rows.results.map(decode)
}
export async function loreRead(db:D1Database,owner:string,input:unknown){
 const q=query.parse(input); const {book:b,head:h}=await getState(db,owner,q.id);
 check(b&&h,"未找到该作品设定");
 const meta={id:q.id,rev:b.rev,loreRev:h.loreRev,locked:!!h.locked,digest:h.digest,scope:q.scope};
 if(q.scope==="status"){
   const n=await db.prepare("SELECT scope,count(*) AS n FROM lore_entries WHERE owner=? AND book=? GROUP BY scope").bind(owner,q.id).all<{scope:string,n:number}>();
   const {ids,pending,trials,archives,chapters,read,orders,marks,extra,done,pos}=b;
   return {...meta,profile:profileFor(b),counts:Object.fromEntries(n.results.map(x=>[x.scope,x.n])),state:{ids,pending,trials:trials.length,archives:archives.length,chapters:Object.keys(chapters).length,read,orders:orders.length,marks:marks.length,extra:extra.length,done,pos,facts:notesFor(b,ids.slice(0,ids.length-Number(pending))).length}}
 }
 if(q.scope==="facts"){
   const items=notesFor(b,b.ids.slice(0,b.ids.length-Number(b.pending))).filter(x=>(!q.kind||q.kind===x.kind)&&(!q.key||x.key===q.key)&&(!q.keys||q.keys.includes(x.key))&&(!q.name||x.key===q.name||x.who===q.name));
   return {...meta,total:items.length,items:items.slice(q.offset,q.offset+q.limit)}
 }
 const items=(await readEntries(db,owner,q.id,q.scope,q.key)).filter(x=>(!q.keys||q.keys.includes(x.key))&&(!q.kind||q.kind===x.kind)&&(!q.name||q.name===x.name||x.aliases.includes(q.name)));
 const version=await db.prepare("SELECT loreRev FROM lore_heads WHERE owner=? AND book=?").bind(owner,q.id).first<number>("loreRev");
 check(version===h.loreRev,"版本冲突");
 const page=items.slice(q.offset,q.offset+q.limit);
 return {...meta,total:items.length,items:q.indexOnly?page.map(({fields,...r})=>r):page}
}
export async function writeLore(db:D1Database,owner:string,operation:"init"|"commit",input:unknown){
 check(owner,"未登录");
 const payload=operation==="init"?init.parse(input):commit.parse(input);
 const {id,requestId,rev,loreRev,entries}=payload;
 const fp=await digest({operation,payload});
 const receipt=async()=>{
  const old=await db.prepare("SELECT fingerprint,receipt FROM lore_ops WHERE owner=? AND book=? AND requestId=?").bind(owner,id,requestId).first<{fingerprint:string,receipt:string}>();
  if(!old)return null;
  check(old.fingerprint===fp,"请求编号已用于不同内容");
  return {...JSON.parse(old.receipt),replayed:true}
 };
 const repeat=await receipt();if(repeat)return repeat;
 check(new Set(entries.map(x=>x.key)).size===entries.length,"条目 ID 重复");
 const {book:old,head}=await getState(db,owner,id);
 const first=operation==="init",gate="gate" in payload?payload.gate:undefined;
 if(first){
  check(!old&&!head&&rev===0&&loreRev===0&&payload.profile,"作品已存在或初始化版本无效");
 }else{
  check(old&&head&&head.loreRev===loreRev&&old.rev===rev,"版本冲突");
  check(entries.length||gate||payload.profile,"不能提交空变更")
 }
 const b=old??bookBase(payload.profile!.title,id);
 const all=new Map((first?[]:await readEntries(db,owner,id)).map(x=>[x.key,x]));
 for(const x of entries){
  const prev=all.get(x.key);
  check(!prev||prev.scope===x.scope&&prev.kind===x.kind,"禁止将计划改为事实或跨区移动条目");all.set(x.key,x)
 }
 const final=sortEntries(Array.from(all.values()));
 const names=new Set<string>();
 for(const x of final)for(const n of [x.name,...x.aliases]){
  const k=x.scope+":"+x.kind+":"+n;
  check(!names.has(k),"同类条目名称或别名冲突");names.add(k)
 }
 Object.assign(b,payload.profile??{});
 b.rev=rev+1;b.loreRev=loreRev+1;b.locked=first?true:gate?gate==="lock":!!head?.locked;
 validate(b);
 const hash=await digest({id,profile:profileFor(b),entries:final,locked:b.locked});
 check(hash!==head?.digest,"设定没有变化");
 const result={id,requestId,rev:b.rev,loreRev:b.loreRev,digest:hash,locked:b.locked,canon:final.filter(r=>r.scope==="canon").length,plan:final.filter(r=>r.scope==="plan").length};
 const t=Date.now();
 const commands=[
 db.prepare("INSERT INTO lore_ops(owner,book,requestId,fingerprint,receipt) VALUES(?,?,?,?,?)").bind(owner,id,requestId,fp,JSON.stringify(result)),
 first?db.prepare("INSERT INTO books(owner,id,rev,title,genre,total,updated) VALUES(?,?,?,?,?,0,?)").bind(owner,id,1,b.title,b.genre,t):
 db.prepare("UPDATE books SET rev=CASE WHEN rev=? THEN rev+1 ELSE NULL END,title=?,genre=?,updated=? WHERE owner=? AND id=?").bind(rev,b.title,b.genre,t,owner,id),
 first?db.prepare("INSERT INTO lore_heads(owner,book,loreRev,locked,digest) VALUES(?,?,1,1,?)").bind(owner,id,hash):
 db.prepare("UPDATE lore_heads SET loreRev=CASE WHEN loreRev=? THEN loreRev+1 ELSE NULL END,locked=?,digest=? WHERE owner=? AND book=?").bind(loreRev,Number(b.locked),hash,owner,id),
 ...(!first?[db.prepare("DELETE FROM pages WHERE owner=? AND book=?").bind(owner,id)]:[]),
 ...pagesFor(db,owner,b),
 ...entries.map(x=>db.prepare("INSERT INTO lore_entries(owner,book,key,scope,kind,name,aliases,fields) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner,book,key) DO UPDATE SET name=excluded.name,aliases=excluded.aliases,fields=excluded.fields").bind(owner,id,x.key,x.scope,x.kind,x.name,JSON.stringify(x.aliases),JSON.stringify(x.fields)))
 ];
 try{await db.batch(commands)}
 catch(e){const reply=await receipt();if(reply)return reply;if(/UNIQUE|NOT NULL/.test(String(e)))throw new Error("版本冲突");throw e}
 return {...result,replayed:false}
}
export function guardSave(old:Book|null,b:Book){
 if(!old?.loreRev){check(!b.loreRev&&!b.locked,"请通过设定接口建书");return}
 check(!old.locked,"正文执笔已锁定");
 check(old.loreRev===b.loreRev&&old.locked===b.locked&&canon(profileFor(old))===canon(profileFor(b))&&canon(old.extra)===canon(b.extra),"请通过设定接口更新基础档案");
}


export {entry as loreEntrySchema, profile as loreProfileSchema};
