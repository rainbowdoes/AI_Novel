import {readPublication} from "../../db/publication";
import {directorContracts} from "../../lib/director-contract";
import {chapterBrief,workshopCall} from "../../db/director";
import {isPartialPlan} from "../../lib/workshop";
import {batchContracts} from "../../lib/batch-contract";
import {dispatchBatch} from "../../db/batch";
import {env} from "cloudflare:workers";
import {contracts} from "../../lib/lore-contract";
import {dispatchLore} from "../../db/dispatch";
import {identity,list,loadBook,save} from "../../db/store";
import {add,check,readAnswer} from "../../lib/story";
export const dynamic="force-dynamic";
const str={type:"string"},int={type:"integer"};
const tool=(name:string,description:string,properties:object,required:string[],readOnlyHint=true)=>({name,description,inputSchema:{type:"object",properties,required,additionalProperties:false},annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false}});
const tools=[
 ...[...contracts,...batchContracts,...directorContracts].map(x=>tool(x.name,x.description,x.properties,x.required,x.read)),
 tool("qiye_publication","授权的正文同步专用，只读。传 id 返回定稿与独立待审目录 manifest 和 readme，另传 chapter 取指定章节文件 content 与 sha256。包含未定稿内容，仅在作者明确允许的范围内同步，不得擅自发布。",{id:str,chapter:{type:"integer",minimum:1}},["id"]),
 tool("qiye_books","列出当前用户栖页书架中的书名、id、版本与章数。demo 是独立示例。",{},[]),
 tool("qiye_read","按从 1 开始的章号读取一章正文，默认当前章。不得向读者泄露后文。",{id:str,chapter:int},["id"]),
 tool("qiye_brief","执笔前取分层记忆、独立设定、已批沙盘、材料清单与版本。默认主线下一章，可指定章号衔接连续可用的待审前稿（仅临时参考）。partial 时只交付选定节拍，不提交整章。锁定不返回写作材料。chapter=0 仅读设定或 init:preflight。",{id:str,chapter:int,instruction:str},["id"]),
 tool("qiye_draft","仅用于单章，连续主线提交会采用上一章。批量请用 qiye_batch_draft。旧客户端可用 chapter=0、rev=0、trial=false 和 answer 中的 {operation:qiye_init_book,payload} 提交获授权的首次作品档案，绝不创建章节。用户要求写入栖页时，将一章原创稿保存为待采用章或独立试稿。必须先取 brief 并原样使用 rev。chapter 从 1 开始。answer 是含 title、body、notes 及可选 summary（200 字内本章摘要，供后续前情提要）的 JSON 字符串，notes 参照 brief；引句会自动校正，无法定位的记忆被剔除并在回执中列出。仅沿主线续写才会确认上一待采用章。",{id:str,rev:int,chapter:int,trial:{type:"boolean"},answer:str},["id","rev","chapter","trial","answer"],false)
];
const versions=["2025-06-18","2025-11-25","2026-07-28"];
export async function POST(req:Request){
 const m=await req.json() as {id?:number|string,method:string,params?:{name:string,arguments:Record<string,unknown>}};
 const respond=(result:unknown)=>Response.json({jsonrpc:"2.0",id:m.id??null,result});
 const content=(v:unknown,isError=false)=>respond({content:[{type:"text",text:typeof v==="string"?v:JSON.stringify(v)}],isError});
 if(m.method==="server/discover")return respond({supportedVersions:versions,capabilities:{tools:{}}});
  if(m.method==="initialize"){
  // Echo a supported client version so negotiation stays consistent with server/discover.
  const asked=(m.params as {protocolVersion?:unknown}|undefined)?.protocolVersion;
  const protocolVersion=typeof asked==="string"&&versions.includes(asked)?asked:versions[versions.length-1];
  return respond({protocolVersion,capabilities:{tools:{}},serverInfo:{name:"qiye",version:"5.1"}});
 }
 if(m.method==="tools/list")return respond({tools});
 if(m.method.startsWith("notifications/"))return new Response(null,{status:202});
 if(m.method!=="tools/call")return Response.json({jsonrpc:"2.0",id:m.id??null,error:{code:-32601,message:"Method not found"}});
 try{
  const owner=await identity();check(owner,"请登录后重试");
  const name=m.params?.name,a=m.params?.arguments||{};
  if(name==="qiye_publication")return content(await readPublication(env.DB!,owner,a));
  if(name==="qiye_books")return content(await list(owner));
  if(name==="qiye_workshop_read"||name==="qiye_workshop_save")return content(await workshopCall(env.DB!,owner,name,a));
  const queue=await dispatchBatch(env.DB!,owner,name||"",a);if(queue!==null)return content(queue);
  const response=await dispatchLore(env.DB!,owner,name||"",a);if(response!==null)return content(response);
  const b=await loadBook(owner,String(a.id));check(b,"找不到这本书，请先在栖页创建");
  const at=Number(a.chapter??(name==="qiye_read"?b.ids.indexOf(b.pos)+1:b.ids.length+1))-1;
  check(Number.isInteger(at)&&at>=0&&(name==="qiye_brief"||at<=b.ids.length),"请检查章号");
  if(name==="qiye_read"){const c=b.chapters[b.ids[at]];check(c,"尚无正文");return content({title:c.title,body:c.body})}
  if(b.locked)return content({id:b.id,rev:b.rev,loreRev:b.loreRev,locked:true,message:"正文执笔已锁定，请先核对设定。"},name==="qiye_draft");
  if(name==="qiye_brief")return content(await chapterBrief(env.DB!,owner,b,at+1,String(a.instruction||"")));
  if(name==="qiye_draft"){
   check(a.rev===b.rev&&typeof a.trial==="boolean","请重新获取创作上下文并检查版本");
   check(a.trial||!isPartialPlan(b.workshop,at+1),"请在沙盘完成所有节拍再提交整章");
    const {chapter:{summary,...c},report}=readAnswer(String(a.answer));
    const newId=add(b,c,at,a.trial);
    if(summary)b.summaries={...b.summaries,[newId]:summary};
    return content({...await save(owner,b),title:c.title,trial:a.trial,...(report?{repair:report}:{})});
  }
  return content("未知操作",true);
 }catch(e){return content(e instanceof Error&&/^[\u3400-\u9fff]/.test(e.message)?e.message:"请检查请求格式、书籍版本或条目字段",true)}
}
