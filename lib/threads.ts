import {check,type Book,type Note} from "./story";
export type Goal={origin:string;key:string;from:number;to:number;priority:boolean};
export type Thread={origin:string;first:number;last:number;note:Note;goal?:Goal};
export function validateGoals(b:Book){
 const goals=b.threadGoals;
 if(goals===undefined)return;
 check(Array.isArray(goals)&&goals.length<=2000,"请检查伏笔计划格式");
 const seen=new Set<string>();
 for(const x of goals){
  check(x&&Object.keys(x).length===5&&typeof x.priority==="boolean"&&typeof x.origin==="string"&&Object.hasOwn(b.chapters,x.origin)&&
   b.chapters[x.origin].notes.some(y=>y.kind==="伏笔"&&y.key===x.key&&y.stage==="埋设"),"未找到伏笔的埋设原文");
  const uid=JSON.stringify([x.origin,x.key]);
  check(!seen.has(uid)&&Number.isSafeInteger(x.from)&&Number.isSafeInteger(x.to)&&x.from>0&&x.to>=x.from&&x.to<=1000000,"请检查伏笔的安排区间");
  seen.add(uid);
 }
}
export function threads(b:Book,at=b.ids.length){
 const goals=new Map((b.threadGoals??[]).map(g=>[JSON.stringify([g.origin,g.key]),g]));
 const data=new Map<string,Thread>();
 b.ids.slice(0,Math.min(at,b.ids.length-Number(b.pending))).forEach((id,i)=>{
  for(const note of b.chapters[id].notes){
   if(note.kind!=="伏笔")continue;
   const current=data.get(note.key);
   const origin=current?.origin??id;
   data.set(note.key,{origin,note,first:current?.first??i+1,last:i+1,goal:goals.get(JSON.stringify([origin,note.key]))});
  }
 });
 return [...data.values()].sort((a,b)=>Number(a.note.stage==="兑现")-Number(b.note.stage==="兑现")||
  Number(!!b.goal?.priority)-Number(!!a.goal?.priority)||(a.goal?.to??Infinity)-(b.goal?.to??Infinity)||a.last-b.last);
}
export function upcoming(b:Book,at:number){
 return threads(b,at).filter(x=>x.goal&&x.note.stage!=="兑现"&&x.goal.from<=at+1);
}
