import {z} from "zod";
import {check} from "../lib/story";
import {getState} from "./lore";
import {publication} from "../lib/publication.mjs";
const query=z.strictObject({
 id:z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
 chapter:z.number().int().min(1).max(1000000).optional()
});
type Row={chapter:number;title:string;body:string;status:"official"|"pending"};
export async function readPublication(db:D1Database,owner:string,input:unknown){
 check(owner,"请先登录");
 const {id,chapter}=query.parse(input);
 const {book}=await getState(db,owner,id);
 check(book,"作品不存在");
 // Single-chapter drafts, trials and historical lines are not in either list.
 const official=book.ids.length-Number(book.pending);
 const rows:Row[]=[];
 for(let n=1;n<=official;n++){
  if(chapter!==undefined&&n!==chapter)continue;
  const {title,body}=book.chapters[book.ids[n-1]];
  rows.push({chapter:n,title,body,status:"official"});
 }
 const [live,pending]=await db.batch([
  db.prepare("SELECT rev FROM books WHERE owner=? AND id=?").bind(owner,id),
  db.prepare("SELECT chapterNo,title,body FROM batch_queue WHERE owner=? AND book=? AND status='pending' AND (? IS NULL OR chapterNo=?) ORDER BY chapterNo").bind(owner,id,chapter??null,chapter??null)
 ]);
 check((live.results[0] as {rev:number}|undefined)?.rev===book.rev,"作品已更新，请重新读取");
 for(const x of pending.results as {chapterNo:number;title:string;body:string}[]){
  check(x.chapterNo>book.ids.length,"待审与主线章号冲突");
  rows.push({chapter:x.chapterNo,title:x.title,body:x.body,status:"pending"});
 }
 return publication(id,book.title,rows,chapter);
}
