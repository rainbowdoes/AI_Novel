import {persistBook} from "./persist";
import {env} from "cloudflare:workers";
import {headers} from "next/headers";
import {authorAccess} from "../lib/access";
import {Book,Card} from "../lib/story";
export async function identity(){
 const auth=(await headers()).get("authorization");
 return authorAccess(auth,env.QIYE_PASSWORD,import.meta.env.DEV)?"author":"";
}
export async function list(owner:string){
 return (await env.DB!.prepare("SELECT b.id,b.rev,b.title,b.genre,b.total,b.updated,h.loreRev,h.locked FROM books b LEFT JOIN lore_heads h ON h.owner=b.owner AND h.book=b.id WHERE b.owner=? ORDER BY b.updated DESC").bind(owner).all<Card>()).results.map(({locked,loreRev,...card})=>loreRev?{...card,loreRev,locked:!!locked}:card)
}
export async function loadBook(owner:string,id:string):Promise<Book|null>{
 const rows=await env.DB!.prepare("SELECT data FROM pages WHERE owner=? AND book=? ORDER BY part").bind(owner,id).all<{data:string}>();
 return !rows.results.length?null:JSON.parse(rows.results.map(r=>r.data).join(""));
}
export async function save(owner:string,b:Book){return persistBook(env.DB!,owner,b)}
