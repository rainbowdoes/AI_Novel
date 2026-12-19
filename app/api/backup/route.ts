import {env} from "cloudflare:workers";
import {identity} from "../../../db/store";
import {exportArchive,restoreArchive} from "../../../db/backup";
export const dynamic="force-dynamic";

function reply(value:unknown,status=200){
 return Response.json(value,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
function fail(e:unknown){
 const message=e instanceof Error?e.message:"";
 if(message==="版本冲突")return reply({error:"作品或队列版本已更新，请同步后重新导出"},409);
 return reply({error:/^[\u3400-\u9fff]/.test(message)?message.slice(0,180):"请核对备份格式与完整性，再试一次"},400)
}
export async function GET(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后导出"},401);
 if(req.headers.get("x-qiye")!=="backup")return reply({error:"请从书房发起导出"},403);
 const q=new URL(req.url).searchParams;
 try{
  return reply(await exportArchive(env.DB!,owner,{id:q.get("id"),rev:Number(q.get("rev")??NaN),loreRev:Number(q.get("loreRev")??NaN)}));
 }catch(e){return fail(e)}
}
export async function POST(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后导入"},401);
 if(req.headers.get("x-qiye")!=="restore"||!req.headers.get("content-type")?.includes("application/json"))return reply({error:"请从书房发起导入"},403);
 try{
  return reply(await restoreArchive(env.DB!,owner,await req.json()),201);
 }catch(e){return fail(e)}
}
