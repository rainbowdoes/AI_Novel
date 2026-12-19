import {env} from "cloudflare:workers";
import {identity} from "../../../db/store";
import {loreRead} from "../../../db/lore";
export const dynamic="force-dynamic";
const respond=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(req:Request){
 const owner=await identity();
 if(!owner)return respond({error:"请先登录"},401);
 const p=new URL(req.url).searchParams;
 try{return respond(await loreRead(env.DB!,owner,{id:p.get("id"),scope:p.get("scope")||"canon",indexOnly:p.get("index")==="1",
 key:p.get("key")||undefined,kind:p.get("kind")||undefined,name:p.get("name")||undefined,offset:Number(p.get("offset")||0),limit:60}))}
 catch{return respond({error:"设定读取失败，请同步后重试"},404)}
}
