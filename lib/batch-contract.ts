import type {Note} from "./story";

// Queue mutations always carry both the last seen book and queue revisions.
const s={type:"string"},pos={type:"integer",minimum:1},rev={type:"integer",minimum:0};
const id={id:s},write={...id,rev,queueRev:rev,requestId:s};
const range={from:pos,to:pos};
const common=Object.keys(write);
const note={type:"object",properties:{
 kind:{type:"string",enum:["事件","人物","关系","状态","认知","伏笔"]},key:s,value:s,quote:s,who:s,
 stage:{type:"string",enum:["埋设","推进","延后","部分兑现","兑现"]}
},required:["kind","key","value","quote"],additionalProperties:false};
export const batchContracts=[
 {name:"qiye_batch_list",read:true,description:"按章号读取独立队列。默认 pending 全文与快照，按需传 chapterNo 或 from/to。单章 includePrevious 可读上版作对比。indexOnly=true 只取目录，offset 从 0 起，limit 默认 3，最大 20。返回 rev、loreRev、queueRev。review 给出程序检查与复核原因，audit 是提交者自评，草稿并非已发生事实。",
 properties:{...id,...range,chapterNo:pos,indexOnly:{type:"boolean"},includePrevious:{type:"boolean"},status:{type:"string",enum:["pending","approved","discarded","all"]},offset:rev,limit:{...pos,maximum:20}},required:["id"]},
 {name:"qiye_batch_draft",read:false,description:"获准执笔并解锁后，先 list 取 rev、queueRev。重试沿用 requestId。按章号提交完整待审稿。notes 至少含一条事件，各项含逐字引句，认知加 who，伏笔加 stage，禁止计划。snapshot 为状态 JSON，snapshotQuote 为本章原句，audit 含自评 passed、summary。前文变化后按序核对受影响章节，复核后即使正文不变也用新请求号重提。服务端另做确定性检查：复述前章、禁词会阻止转正；字数偏离与段落重复仅作提示。不会转正。",
 properties:{...write,chapterNo:pos,title:s,body:s,notes:{type:"array",items:note},snapshot:{type:"object",additionalProperties:true},snapshotQuote:s,summary:{type:"string",maxLength:1200,description:"可选。本章 120 字内摘要，转正后用于长篇前情提要"},
 audit:{type:"object",properties:{passed:{type:"boolean"},summary:s,words:pos,bodySha256:s},required:["passed","summary"],additionalProperties:true}},
 required:[...common,"chapterNo","title","body","notes","snapshot","snapshotQuote","audit"]},
 {name:"qiye_batch_approve",read:false,description:"仅作者明确批准确切范围后调用。先查 list，按最新 rev、queueRev 将连续 pending 章及其引文事实、伏笔、快照原子转正，from 必须为正式末章加一，to 含末章。需先处理 review 中的阻断和复核项。不会解锁。",properties:{...write,...range},required:[...common,"from","to"]},
 {name:"qiye_batch_discard",read:false,description:"仅获作者明确撤销授权后调用。chapterNo 指定一章，或 from/to 指定连续区间，或 all=true 软丢弃全部 pending。后续待审稿保留并标为需复核。不会更改主线。",properties:{...write,...range,chapterNo:pos,all:{type:"boolean"}},required:common}
];
export type DraftReview={status:"ready"|"stale"|"blocked";issues:string[];warnings?:string[];changedAt?:number;checked:boolean};
export type ReviewIndex={chapterNo:number; title:string; words:number; revision:number;updated:number; status:string; review:DraftReview; audit:{passed:boolean;summary:string;[k:string]:unknown}};
export type PreviousDraft={revision:number;title:string;body:string;words:number;snapshot:Record<string,unknown>;notes:Note[];snapshotQuote:string};
export type ReviewChapter=ReviewIndex & {summary?:string;body:string;notes:Note[];snapshotQuote:string;snapshot:Record<string,unknown>;hooks:{key:string;value:string;stage:string;quote:string}[];previous?:PreviousDraft};
