import {identity,loadBook} from "../../../db/store";
import {persistBook} from "../../../db/persist";
import {readEntries} from "../../../db/lore";
import {check} from "../../../lib/story";
import {validateWorkshop} from "../../../lib/workshop";
import {env} from "cloudflare:workers";

export const dynamic="force-dynamic";
const reply=(v:unknown,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"private, no-store"}});
const fail=(e:unknown)=>reply({error:e instanceof Error&&/^[\u3400-\u9fff]/.test(e.message)?e.message:"工作区同步失败，请重试"},409);

export async function GET(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后读取"},401);
 try{
  const p=new URL(req.url).searchParams,id=p.get("id")!,rev=Number(p.get("rev"));
  const db=env.DB!;
  const entries=await readEntries(db,owner,id,"canon");
  const [book,drafts]=await db.batch([
   db.prepare("SELECT rev FROM books WHERE owner=? AND id=?").bind(owner,id),
   db.prepare("SELECT chapterNo FROM batch_queue WHERE owner=? AND book=? AND status='pending' ORDER BY chapterNo").bind(owner,id)
  ]);
  check((book.results[0] as {rev:number}|undefined)?.rev===rev,"作品已更新，请同步最新版本");
  return reply({entries,rev,pending:drafts.results.map(x=>(x as {chapterNo:number}).chapterNo)});
 }catch(e){return fail(e)}
}

export async function POST(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后保存"},401);
 if(req.headers.get("x-qiye")!=="director")return reply({error:"请求来源无效"},403);
 try{
  const data=await req.json() as {id:string,rev:number,workshop?:unknown,styleRefs?:string[],threadGoals?:import("../../../lib/threads").Goal[]};
  const b=await loadBook(owner,data.id);
  check(b&&b.rev===data.rev,"作品已更新，请同步最新版本");
  if(data.workshop!==undefined)b.workshop=validateWorkshop(data.workshop);
  else if(data.styleRefs!==undefined)b.styleRefs=data.styleRefs;
  else if(data.threadGoals!==undefined)b.threadGoals=data.threadGoals;
  else throw Error("未提供要保存的内容");
  return reply(await persistBook(env.DB!,owner,b,true));
 }catch(e){return fail(e)}
}
