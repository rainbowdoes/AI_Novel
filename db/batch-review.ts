import type {Book,Note} from "../lib/story";
import type {DraftReview} from "../lib/batch-contract";

// A checked item passed the mechanical checks at submission. This does not make
// the submitter's interpretation of an excerpt a verified fact.
export type Checks={checked?:boolean;changedAt?:number;previous?:number;contentDigest?:string;lint?:string[];warn?:string[]};
export function splitAudit(raw:string){
 const {__qiyeV4,...audit}=JSON.parse(raw);
 return {audit,checks:(__qiyeV4??{}) as Checks};
}
type Pending={chapterNo:number;hooks:string;passed:number;changedAt:number|null;checked:number|null;lint?:string|null;warn?:string|null};
export async function pendingThrough(db:D1Database,owner:string,b:Book,through:number){
 const result=await db.prepare(`SELECT chapterNo,hooks,json_extract(audit,'$.passed') AS passed,
  json_extract(audit,'$.__qiyeV4.changedAt') AS changedAt,json_extract(audit,'$.__qiyeV4.checked') AS checked,
  json_extract(audit,'$.__qiyeV4.lint') AS lint,json_extract(audit,'$.__qiyeV4.warn') AS warn
  FROM batch_queue WHERE owner=? AND book=? AND status='pending' AND chapterNo>? AND chapterNo<=? ORDER BY chapterNo`)
  .bind(owner,b.id,b.ids.length,through).all<Pending>();
 return result.results;
}
const list=(raw:unknown):string[]=>{try{const v=typeof raw==="string"?JSON.parse(raw):raw;return Array.isArray(v)?v.filter(x=>typeof x==="string"):[]}catch{return []}};
export function reviewPrefix(b:Book,pending:Pending[]){
 const reviews=new Map<number,DraftReview>();
 const seen=new Map<string,{chapter:number;stage:string}>();
 function track(no:number,notes:Note[]){
  const issues:string[]=[];
  for(const m of notes){
   if(m.kind!=="伏笔")continue;
   const old=seen.get(m.key);
   if(!old&&m.stage!=="埋设")issues.push("伏笔「"+m.key+"」尚未埋设，不能直接"+m.stage+"。");
   else if(old?.stage==="兑现")issues.push("伏笔「"+m.key+"」已在第 "+old.chapter+" 章兑现，请为新线索另取名称。");
   else if(old&&m.stage==="埋设")issues.push("伏笔「"+m.key+"」已在第 "+old.chapter+" 章出现，请沿用其进度。");
   else seen.set(m.key,{chapter:no,stage:m.stage!});
  }
  return issues;
 }
 for(let i=0;i<b.ids.length;i++)track(i+1,b.chapters[b.ids[i]].notes);
 let next=b.ids.length+1,missing=0,stale=0,failed=0,invalid=0;
 for(const row of pending){
  const n=row.chapterNo;
  if(next!==n&&!missing)missing=next;
  const issues:string[]=[];
  if(missing)issues.push("请先补齐第 "+missing+" 章待审稿。");
  else if(stale)issues.push("请先复核第 "+stale+" 章。");
  else if(invalid||failed)issues.push("请先处理第 "+(invalid||failed)+" 章的审查问题。");
  if(row.changedAt){
   issues.push("第 "+row.changedAt+" 章已修改或撤销，请复核本章衔接后重新提交。");
   stale||=n;
  }
  if(!row.passed){issues.push("提交者自评未通过，请修订后重新提交。");failed||=n}
  const lint=list(row.lint),warnings=list(row.warn);
  if(lint.length){issues.push(...lint.map(x=>"程序检查："+x));failed||=n}
  if(!missing){
   const errs=track(n,JSON.parse(row.hooks));
   if(errs.length){issues.push(...errs);invalid||=n}
  }
  reviews.set(n,{status:row.changedAt?"stale":issues.length?"blocked":"ready",
    checked:!!row.checked,issues,...(warnings.length?{warnings}:{}),...(row.changedAt?{changedAt:row.changedAt}:{})});
  next=n+1;
 }
 return {reviews,track,missing,stale,invalid,failed,next};
}
