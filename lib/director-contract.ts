const text={type:"string"},n={type:"integer",minimum:1};
const data={chapter:n,arc:text,scene:text,knowledge:text,timeline:text,cost:text,limits:text,
 beats:{type:"array",items:text},approved:{type:"integer",minimum:0,maximum:3},from:n,to:n};
export const directorContracts=[
 {name:"qiye_workshop_read",read:true,description:"只在导演规划或作者要求时按章读取微卷、沙盘与节拍。返回 rev 及 record，未规划为 null。不是已发生事实，勿向读者泄露。",properties:{id:text,chapter:n},required:["id","chapter"]},
 {name:"qiye_workshop_save",read:false,description:"作者要求保存时先 read，按最新 rev 保存单章完整规划，不解锁或写正文。approved 0 草稿，1 微卷，2 沙盘，3 节拍。仅作者明确同意才传 confirm=true 逐级确认或切换已批范围。from/to 从 1 开始含末拍，无节拍均传 1。修改前置阶段须降低批准级别。",properties:{id:text,rev:{type:"integer",minimum:0},confirm:{type:"boolean"},record:{type:"object",properties:data,required:Object.keys(data),additionalProperties:false}},required:["id","rev","record"]}
];
