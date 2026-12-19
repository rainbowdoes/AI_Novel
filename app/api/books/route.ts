import {identity,list,loadBook,save} from "../../../db/store";
export const dynamic="force-dynamic";
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后打开你的书房"},401);
 const url=new URL(req.url),id=url.searchParams.get("id");
 return reply(id?{book:await loadBook(owner,id)}:{cards:await list(owner)});
}
export async function POST(req:Request){
 const owner=await identity();if(!owner)return reply({error:"请登录后保存"},401);
 if(req.headers.get("x-qiye")!=="save")return reply({error:"请求来源无效"},403);
 try{return reply(await save(owner,await req.json()))}
 catch(e){
 const msg=e instanceof Error?e.message:"";
 if(msg==="版本冲突")return reply({error:"另一处已更新本书。请先备份本页，再同步最新版本。"},409);
 return reply({error:/^[\u3400-\u9fff]/.test(msg)?msg:"保存失败，请重试或先导出备份"},400);
 }
}
