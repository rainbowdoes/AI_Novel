import type {Book} from "./story";

// These two formats include author-only data. Never send them to the AI endpoint.
export function isFullBackup(raw:string):boolean {
 if(!raw.trimStart().startsWith("{"))return false;
 try{
  const version=JSON.parse(raw)?.format;
  return version==="qiye-full/2"||version==="qiye-lore/1";
 }catch{return false}
}
async function fail(res:Response):Promise<never>{
 const info=await res.json().catch(()=>null) as {error?:string}|null;
 throw new Error(info?.error || "备份服务暂时不可用，请稍后重试");
}
export async function exportFull(b:Book):Promise<void>{
 let blob:Blob;
 if(!b.rev&&!b.loreRev){
  // The built-in sample can be backed up without first adding it to the shelf.
  blob=new Blob([JSON.stringify({format:"qiye-full/2",book:b,entries:[],queueRev:0,queue:[],history:[]})],{type:"application/json;charset=utf-8"});
 }else{
  const q=new URLSearchParams({id:b.id,rev:String(b.rev),loreRev:String(b.loreRev??0)});
  const res=await fetch("/api/backup?"+q,{cache:"no-store",headers:{"X-Qiye":"backup"}});
  if(!res.ok)await fail(res);
  if(!res.headers.get("content-type")?.includes("application/json"))throw Error("请先登录后再导出备份");
  blob=await res.blob();
 }
 const href=URL.createObjectURL(blob);
 const a=document.createElement("a");
 a.href=href;a.download=b.id+"-"+b.title+"-栖页备份-v"+b.rev+".json";
 a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
}
export async function restoreFull(raw:string):Promise<{id:string}>{
 if(!isFullBackup(raw))throw Error("无法识别完整备份格式");
 const res=await fetch("/api/backup",{method:"POST",headers:{"Content-Type":"application/json","X-Qiye":"restore"},body:raw});
 if(!res.ok)await fail(res);
 const data=await res.json() as {id?:string};
 if(typeof data?.id!=="string")throw Error("未收到副本编号，请同步书架确认");
 return {id:data.id};
}
