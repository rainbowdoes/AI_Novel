import {Book,Chapter,bookBase,check,demo,line,parseAnswer,uid,validate,nth} from "./story";
export function readBackup(raw:string,filename:string){
 if(!raw.trim().startsWith("{")){
  const b=bookBase(filename.replace(/\.[^/.]+$/,"")||"导入作品");
  const matches=raw.trim().split(/(?=^(?:#+ *)?第[一二三四五六七八九十零〇百千两\d]+章[ \t　]?.*$)/m).filter(s=>s.trim());
  for(const s of matches){
   const id=uid(),c=/^(?:#+ *)?第.+章/.test(s.trim().split("\n")[0])?parseAnswer(s):{title:b.ids.length?"正文":"开篇",body:s.trim(),notes:[]};
   if(!c.body){c.body=c.title||s.trim();c.title="无题"}
   c.title=c.title||"无题";
   b.ids.push(id);b.chapters[id]=c;
  }
  b.pos=b.ids[0]||"";b.read=b.pos?1:0;
  validate(b);return [b];
 }
 const data=JSON.parse(raw);
 if(data.format==="qiye/1"){
  const b={...data.book,id:uid(),rev:0} as Book;validate(b);return [b];
 }
 check(data.format==="custom-fiction/1","仅支持栖页备份、项目记忆库和 TXT 章节");
 return Object.values(data.books).map((obj)=>{
  const source=obj as {profile:Record<string,string|object>,profile_updates:{anchor:string,fields:object}[],main:string[],pending:string|null,chapters:Record<string,{text:string,n:number,changes:Chapter["notes"]}>,archives:Record<string,{main:string[],pending:string|null}>,branches:Record<string,{base:string[],start:number,line:string[]}>,feedback:Book["orders"],plans:{anchor:string,data:object}[],phase:string};
  const ids=source.pending?[...source.main,source.pending]:source.main;
  const p=Object.assign({},source.profile,...source.profile_updates.filter(v=>!v.anchor||ids.includes(v.anchor)).map(v=>v.fields));
  const b=bookBase(p.书名||"未命名作品");
  b.genre=p.题材;b.voice=p.视角;b.length=p.单章篇幅;b.style=[...p.文风指南,...p.认可的样文].join("\n");b.idea=p.阅读体验;
  b.rules=[...p.禁区.map((v:string)=>"避免 "+v),...p.保留决定,...p.常驻约束].join("\n");
  for(const [label,obj] of [["人物",p.人物档案],["设定",p.世界观],["设定",p.别名表]])for(const [key,val] of Object.entries(obj)){
   b.extra.push({key,kind:label,value:typeof val==="string"?val:JSON.stringify(val),quote:""})
  }
  for(const [id,c] of Object.entries(source.chapters)){
    const first=c.text.split("\n")[0];
    const hasTitle=first.length<48&&c.text.includes("\n")&&c.changes.every(m=>c.text.slice(first.length).includes(m.quote));
    b.chapters[id]={title:hasTitle?first.replace(/^#+\s*/,"").replace(/^第.+?章\s*/,"")||"无题":"无题",body:hasTitle?c.text.slice(first.length).trim():c.text,notes:c.changes};
  }
  b.ids=ids;b.pending=!!source.pending;b.pos=ids.at(-1)||"";b.read=ids.length;b.done=source.phase==="完结";
  b.trials=Object.entries(source.branches).map(([name,t])=>({name,start:t.start-1,base:t.base,ids:t.line,pending:false}));
  b.archives=Object.values(source.archives).map(a=>({ids:a.pending?[...a.main,a.pending]:a.main,pending:!!a.pending})).reverse();
  b.orders=source.feedback.map(o=>({...o,anchor:o.anchor||"",scope:o.scope==="本书"?"全书":o.scope}));
  for(const plan of source.plans)if(!plan.anchor||ids.includes(plan.anchor))b.extra.push({key:"导入计划",kind:"计划",value:JSON.stringify(plan.data),quote:""});
  validate(b);return b;
 })
}
export function download(b:Book,txt=false){
 const raw=txt?b.ids.map((id,j)=>nth(j+1)+" "+b.chapters[id].title+"\n\n"+b.chapters[id].body).join("\n\n\n"):JSON.stringify({format:"qiye/1",book:b},null,2);
 const href=URL.createObjectURL(new Blob([raw],{type:"text/plain;charset=utf-8"})),a=document.createElement("a");
 a.href=href;a.download=b.title+(txt?".txt":"-栖页.json");a.click();setTimeout(()=>URL.revokeObjectURL(href),1000)
}
