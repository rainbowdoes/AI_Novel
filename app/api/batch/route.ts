import {env} from "cloudflare:workers";
import {identity} from "../../../db/store";
import {batchList} from "../../../db/batch";
export const dynamic="force-dynamic";
const send=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(req:Request){
 const owner=await identity();
 if(!owner)return send({error:"请先登录"},401);
 const p=new URL(req.url).searchParams;
 try{
  const no=p.get("chapterNo");
  return send(await batchList(env.DB!,owner,{id:p.get("id"),chapterNo:no?Number(no):undefined,includePrevious:!!no,indexOnly:!no,limit:no?1:20,offset:Number(p.get("offset")||0)}));
 }catch{return send({error:"无法读取待审队列，请刷新后重试"},409)}
}
