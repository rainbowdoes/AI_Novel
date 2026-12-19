import {loreRead,writeLore,getState} from "./lore";
import {check} from "../lib/story";

// Legacy clients which cached the first four MCP names use chapter 0 exclusively
// for the book manifest. No chapter can be created with n=0, even on bad input.
export async function dispatchLore(db:D1Database,owner:string,name:string,a:Record<string,unknown>){
 check(owner,"请先登录");
 if(name==="qiye_lore_read")return loreRead(db,owner,a);
 if(name==="qiye_init_book")return writeLore(db,owner,"init",a);
 if(name==="qiye_lore_commit")return writeLore(db,owner,"commit",a);
 if(a.chapter===0&&name==="qiye_brief"){
  const id=String(a.id);
  if(a.instruction==="init:preflight"){
    const {book}=await getState(db,owner,id);
    return {id,rev:book?.rev??0,loreRev:book?.loreRev??0,exists:!!book,manifestOnly:true};
  }
  const query=JSON.parse(String(a.instruction||"{}"));
  return loreRead(db,owner,{...query,id})
 }
 if(a.chapter===0&&name==="qiye_draft"){
  check(a.trial===false&&a.rev===0,"只允许创建从未写入的作品设定");
  const {operation,payload}=JSON.parse(String(a.answer));
  check(operation==="qiye_init_book"&&payload?.id===a.id&&payload?.rev===a.rev,"建书请求不匹配");
  return writeLore(db,owner,"init",payload)
 }
 return null;
}
