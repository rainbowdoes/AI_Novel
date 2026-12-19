import {persistBook} from "./persist";
import {env} from "cloudflare:workers";
import {headers} from "next/headers";
import {authorAccess} from "../lib/access";
import {Book,Card} from "../lib/story";
import {overlayReading,withReading} from "./lore";
export async function identity(){
 const auth=(await headers()).get("authorization");
 return authorAccess(auth,env.QIYE_PASSWORD,import.meta.env.DEV)?"author":"";
}
export async function list(owner:string){
 return (await env.DB!.prepare("SELECT b.id,b.rev,b.title,b.genre,b.total,b.updated,h.loreRev,h.locked FROM books b LEFT JOIN lore_heads h ON h.owner=b.owner AND h.book=b.id WHERE b.owner=? ORDER BY b.updated DESC").bind(owner).all<Card>()).results.map(({locked,loreRev,...card})=>loreRev?{...card,loreRev,locked:!!locked}:card)
}
export async function loadBook(owner:string,id:string):Promise<Book|null>{
 const db=env.DB!;
const {rows:[rows],reading}=await withReading(db,owner,id,[db.prepare("SELECT data FROM pages WHERE owner=? AND book=? ORDER BY part").bind(owner,id)]);
 const pages=rows.results as {data:string}[];
 return overlayReading(!pages.length?null:JSON.parse(pages.map(r=>r.data).join("")),reading);
}
export async function save(owner:string,b:Book){return persistBook(env.DB!,owner,b)}
/** Page turns and bookmarks: no archive rewrite, no revision bump. */
export async function saveReading(owner:string,id:string,input:{pos?:unknown,read?:unknown,marks?:unknown}){
 const pos=typeof input.pos==="string"&&input.pos.length<=80?input.pos:null;
 const read=Number.isSafeInteger(input.read)&&(input.read as number)>=0?input.read as number:null;
 const marks=Array.isArray(input.marks)&&input.marks.length<=2000&&input.marks.every(m=>typeof m==="string"&&m.length<=80)?input.marks as string[]:null;
 if(pos===null||read===null||marks===null)throw new Error("阅读位置无效");
 const db=env.DB!;
 const exists=await db.prepare("SELECT 1 FROM books WHERE owner=? AND id=?").bind(owner,id).first();
 if(!exists)throw new Error("找不到这本书");
 await db.prepare("INSERT INTO reading_state(owner,book,pos,read,marks,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(owner,book) DO UPDATE SET pos=excluded.pos,read=excluded.read,marks=excluded.marks,updated=excluded.updated")
  .bind(owner,id,pos,read,JSON.stringify(marks),Date.now()).run();
 return {ok:true};
}
