import {identity} from "../../../db/store";
import {env} from "cloudflare:workers";
export const dynamic="force-dynamic";
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});

/**
 * Optional AI proxy: the provider key lives in the Worker secret QIYE_AI_KEY and is never sent
 * to the browser. Only an OpenAI-compatible chat body is forwarded; the response streams through.
 */
export async function POST(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后使用书房代理"},401);
 if(req.headers.get("x-qiye")!=="ai")return reply({error:"请求来源无效"},403);
 const key=env.QIYE_AI_KEY;
 if(!key)return reply({error:"书房代理未配置：请设置 QIYE_AI_KEY 密钥，或在 AI 设置中直连接口"},503);
 let body:Record<string,unknown>;
 try{
  const text=await req.text();
  if(text.length>2_000_000)return reply({error:"请求过大"},413);
  body=JSON.parse(text);
  if(!body||typeof body!=="object"||!Array.isArray(body.messages))throw new Error();
 }catch{return reply({error:"请求格式无效"},400)}
 if(!body.model)body.model=env.QIYE_AI_MODEL||"deepseek-chat";
 const url=env.QIYE_AI_URL||"https://api.deepseek.com/v1/chat/completions";
 const upstream=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},body:JSON.stringify(body),signal:req.signal,redirect:"error"});
 const headers=new Headers({"Cache-Control":"no-store","Content-Type":upstream.headers.get("content-type")??"application/json"});
 return new Response(upstream.body,{status:upstream.status,headers});
}
