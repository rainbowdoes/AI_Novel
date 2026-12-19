import {identity,saveReading} from "../../../db/store";
export const dynamic="force-dynamic";
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});

/** Page turns and bookmarks. Stored beside the archive so reading never bumps the book revision. */
export async function POST(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后保存阅读位置"},401);
 if(req.headers.get("x-qiye")!=="reading")return reply({error:"请求来源无效"},403);
 try{
  const data=await req.json() as {id?:unknown,pos?:unknown,read?:unknown,marks?:unknown};
  if(typeof data.id!=="string"||!/^[A-Za-z0-9_-]{1,80}$/.test(data.id))throw new Error("作品编号无效");
  return reply(await saveReading(owner,data.id,data));
 }catch(e){
  const msg=e instanceof Error?e.message:"";
  return reply({error:/^[\u3400-\u9fff]/.test(msg)?msg:"阅读位置保存失败"},400);
 }
}
