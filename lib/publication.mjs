// This module is also used by the standalone sync client. It never receives
// credentials and never serializes the source Book or a raw database row.
export function chapterPath(n) {
  if(!Number.isSafeInteger(n)||n<1||n>1000000)throw Error("章号无效");
  return "chapters/"+String(n).padStart(4,"0")+".txt";
}
const oneLine = s => s.replace(/[\r\n\t]+/g," ").trim();
const escapeMd = s => oneLine(s).replace(/[\\`*_[\]<>|&~]/g,c=>"&#"+c.charCodeAt(0)+";");
const label = x=> x==="official"?"已定稿":"待审稿";
export function formatChapter({chapter,title,status,body}) {
  if(!["official","pending"].includes(status)||typeof body!=="string"||!body.trim()||!title.trim())throw Error("章稿不完整");
  return "第 "+chapter+" 章　"+oneLine(title)+"\n【"+label(status)+"】\n\n"+body;
}
export async function publicHash(text) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
export function serializeManifest(m) {return JSON.stringify(m,null,2)+"\n"}
export function renderReadme(m) {
  const count=m.chapters.filter(x=>x.status==="official").length;
  return ["# 《"+escapeMd(m.title)+"》","",
   "已定稿 "+count+" 章 · 待审 "+(m.chapters.length-count)+" 章","",
   "待审稿可能调整。章节转正后仍可通过原链接阅读。","",
   "| 章节 | 章名 | 状态 |","| --- | --- | --- |",
   ...m.chapters.map(c=>"| [第 "+c.chapter+" 章]("+chapterPath(c.chapter)+") | "+escapeMd(c.title)+" | "+label(c.status)+" |"),
   "","本目录由栖页单向同步。小说正文保留全部权利，详见[内容授权说明](../../RIGHTS.md)。",""].join("\n");
}
export async function publication(id,title,rows,chapter) {
  const chapters=[];
  let previous=0;
  for(const row of rows){
    if(row.chapter<=previous)throw Error("来源出现重复章号或顺序错误");
    previous=row.chapter;
    const path=chapterPath(row.chapter);
    if(chapter!==undefined&&row.chapter!==chapter)continue;
    const content=formatChapter(row);
    const sha256=await publicHash(content);
    if(chapter!==undefined)return {id,chapter,path,content,sha256};
    chapters.push({chapter:row.chapter,title:oneLine(row.title),status:row.status,path,sha256});
  }
  if(chapter!==undefined)throw Error("未找到指定章节");
  const bookTitle=oneLine(title);
  const m={format:"qiye-public/1",id,title:bookTitle,chapters};
  return {id,title:bookTitle,manifest:serializeManifest(m),readme:renderReadme(m)};
}
