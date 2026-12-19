import {validateGoals} from "../lib/threads";
import {checkPlanStep,validateWorkshop,isPartialPlan} from "../lib/workshop";
import {getState,guardSave,canon,pagesFor} from "./lore";
import {type Book,validate,check} from "../lib/story";
export async function persistBook(db:D1Database,owner:string,b:Book,directorOnly=false){
 validate(b);validateGoals(b);
 check(owner,"请先登录");
 const v=b.rev+1,now=Date.now();
 const prev=(await getState(db,owner,b.id)).book;
 if(b.workshop!==undefined)b.workshop=validateWorkshop(b.workshop);
 if(b.styleRefs!==undefined)check(Array.isArray(b.styleRefs)&&b.styleRefs.length<=100&&b.styleRefs.every(k=>typeof k==="string"&&Object.hasOwn(b.chapters,k)),"认可样文无效");
 if(directorOnly){
  check(prev&&prev.rev===b.rev,"版本冲突");
  if (b.workshop) {
   const last = new Map(prev.workshop?.chapters.map(row=>[row.chapter,row]));
   for(const row of b.workshop.chapters) {
    checkPlanStep(last.get(row.chapter),row,true);
    last.delete(row.chapter);
   }
   check(!last.size,"保存工作区不能移除其他章节的规划");
  }
  // Only director annotations can change under a writing lock.
const rest=({workshop,styleRefs,threadGoals,summaries,...other}:Book)=>other;
  check(canon(rest(prev))===canon(rest(b)),"保存创作工作区不能修改正文和档案");
 }else{
  guardSave(prev,b);
  if(prev)check(canon(prev.workshop)===canon(b.workshop),"请单独保存工作区");
  if(prev&&prev.workshop){
   for(const row of prev.workshop.chapters){
    const next=b.ids[row.chapter-1];
    if(next&&next!==prev.ids[row.chapter-1]&&!prev.archives.some(line=>line.ids[row.chapter-1]===next))
      check(!isPartialPlan(prev.workshop,row.chapter),"本批为部分节拍，请完成整章再提交");
   }
  }
 }
 const changesMain=prev&&(prev.pending!==b.pending||prev.done!==b.done||canon(prev.ids)!==canon(b.ids)||
   prev.ids.some(id=>canon(prev.chapters[id])!==canon(b.chapters[id])));
 const free=changesMain?" AND NOT EXISTS (SELECT 1 FROM batch_queue WHERE owner=books.owner AND book=books.id AND status='pending')":"";
 if(changesMain&&await db.prepare("SELECT 1 FROM batch_queue WHERE owner=? AND book=? AND status='pending' LIMIT 1").bind(owner,b.id).first())
   throw new Error("还有独立待审稿，请先完成批审或撤销再调整主线");
 const parts=pagesFor(db,owner,{...b,rev:v});
 // A stale revision deliberately fails the NOT NULL constraint. D1 rolls back the entire batch.
 const head=db.prepare("INSERT INTO books(owner,id,title,genre,total,updated,rev) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,id) DO UPDATE SET title=excluded.title,genre=excluded.genre,total=excluded.total,updated=excluded.updated,rev=CASE WHEN books.rev=excluded.rev-1"+free+" THEN excluded.rev ELSE NULL END")
   .bind(owner,b.id,b.title,b.genre,b.ids.length,now,v);
 if(b.rev>0){
  const old=await db.prepare("SELECT rev FROM books WHERE owner=? AND id=?").bind(owner,b.id).first<number>("rev");
  if(old!==b.rev)throw new Error("版本冲突");
 }
 try{
  await db.batch([head,db.prepare("DELETE FROM pages WHERE owner=? AND book=?").bind(owner,b.id),
   ...parts]);
 }catch(e){if(String(e).includes("NOT NULL"))throw new Error("版本冲突");throw e}
 return {rev:v,updated:now}
}
