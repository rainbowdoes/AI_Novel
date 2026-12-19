import {z} from "zod";
import {check,type Book} from "../lib/story";
import {writingTask} from "../lib/director";
import {checkPlanStep,validateWorkshop,workshopChapter,saveWorkshopChapter,isPartialPlan} from "../lib/workshop";
import {readEntries,getState,canon} from "./lore";
import {persistBook} from "./persist";
import {batchList} from "./batch";
import type {ReviewChapter} from "../lib/batch-contract";

const id=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const chapter=z.number().int().min(1).max(1000000);
const rev=z.number().int().nonnegative();
const get=z.strictObject({id,chapter});
const put=z.strictObject({id,rev,record:z.unknown(),confirm:z.boolean().optional()});

export async function chapterBrief(db:D1Database,owner:string,b:Book,n:number,instruction:string){
 check(owner&&b&&!b.locked,"正文执笔已锁定");
 chapter.parse(n);
 const pending:ReviewChapter[]=[];
 let queueRev:number|undefined;
 const first=b.ids.length+1;
 if(n>first){
  check(!b.pending,"请先确定单章待采用稿");
  for(let start=first;start<n;start+=10){
   const page=await batchList(db,owner,{id:b.id,from:start,to:Math.min(start+9,n-1),limit:10});
   check(b.rev===page.rev&&(queueRev===undefined||queueRev===page.queueRev),"待审版本已变动，请重取上下文");
   queueRev=page.queueRev;
   const rows=page.items as ReviewChapter[];
   check(rows.length===Math.min(n-start,10),"前序待审稿缺章，请先补齐");
   for(const x of rows){
    check(x.chapterNo===first+pending.length&&x.review?.status==="ready","请先复核第"+x.chapterNo+"章，不能沿用失效或缺失的前稿");
    pending.push(x);
   }
  }
 }
 const entries=b.loreRev?await readEntries(db,owner,b.id,"canon"):[];
 const now=await db.prepare("SELECT b.rev,coalesce(h.queueRev,0) AS q FROM books b LEFT JOIN batch_heads h ON b.owner=h.owner AND b.id=h.book WHERE b.owner=? AND b.id=?").bind(owner,b.id).first<{rev:number,q:number}>();
 check(now?.rev===b.rev&&(queueRev===undefined||queueRev===now.q),"版本已更新，请重新获取本章材料");
 return {rev:b.rev,loreRev:b.loreRev??0,queueRev:now.q,chapter:n,partial:isPartialPlan(b.workshop,n),temporary:pending.map(x=>x.chapterNo),...writingTask(b,n-1,instruction,n<first?"改写":"续写",entries,undefined,pending)};
}

export async function workshopCall(db:D1Database,owner:string,name:string,input:unknown){
 const read=name==="qiye_workshop_read";
 check(read||name==="qiye_workshop_save","请检查工作区操作");
 const a=read?get.parse(input):put.parse(input);
 const {book:b}=await getState(db,owner,a.id);
 check(b,"未找到这本书");
 const header={id:b.id,rev:b.rev,locked:!!b.locked};
 if("chapter" in a)return {...header,record:workshopChapter(b.workshop,a.chapter)??null};
 const next=validateWorkshop({chapters:[a.record]}).chapters[0];
 const old=workshopChapter(b.workshop,next.chapter);
 if(old&&canon(old)===canon(next))return {...header,unchanged:true};
 check(b.rev===a.rev,"工作区已更新，请刷新");
 checkPlanStep(old,next,!!a.confirm);
 b.workshop=saveWorkshopChapter(b.workshop,next);
 const result=await persistBook(db,owner,b,true);
 return {...header,rev:result.rev,chapter:next.chapter,approved:next.approved};
}
