"use client";
import type {AIConfig,AITask,AITier} from "../lib/ai";
import type {AIState} from "./use-ai";

const tasks:[AITask,string][]=[["write","执笔"],["extract","记忆抽取"],["audit","审稿"],["plan","沙盘规划"],["revise","修稿"]];
const tiers:[AITier,string][]=[["8k","8K · 精简材料"],["32k","32K · 标准"],["128k","128K · 长上下文"]];

function Input({label,v,change,hint="",secret=false}:{label:string;v:string;change:(s:string)=>void;hint?:string;secret?:boolean}){
 return <label className="field">{label}<input type={secret?"password":"text"} autoComplete="off" value={v} placeholder={hint} onChange={e=>change(e.target.value)}/></label>
}

/** AI settings dialog body. The key stays in page memory; everything else is remembered locally. */
export function AISettings({ai,done,toast}:{ai:AIState;done:()=>void;toast:(s:string)=>void}){
 const c=ai.cfg,set=(p:Partial<AIConfig>)=>ai.setCfg({...c,...p});
 const host=ai.host;
 return <>
  <p className="hint">可直接使用「复制任务」配合 ChatGPT。若要站内一键生成，请填写支持浏览器跨域请求的聊天补全接口，或改用书房代理。</p>
  {host&&<p className="hint">当前由 {host.label||"宿主插件"} 代为发送请求{host.hasKey?"，已配置密钥，可留空下方密钥":"，尚未配置密钥"}{host.model?"，默认模型 "+host.model:""}。</p>}
  <label className="row"><input type="checkbox" checked={!!c.proxy} onChange={e=>set({proxy:e.target.checked})}/>　使用书房代理（密钥保存在服务器的 QIYE_AI_KEY）</label>
  {!c.proxy&&<>
   <Input label="HTTPS 接口完整地址" v={c.url} change={url=>set({url,key:""})}/>
   <Input label="API 密钥 · 刷新页面后清除" v={c.key} secret hint={host?.hasKey?"留空则使用插件配置的密钥":"仅保存在当前页面内存"} change={key=>set({key})}/>
  </>}
  <Input label="默认模型" v={c.model} hint={host?.model||"按服务商提供的模型 ID 填写"} change={model=>set({model})}/>
  <details><summary>按任务指定模型（可选）</summary>
   <div className="pair">{tasks.map(([t,label])=><Input key={t} label={label} v={c.models?.[t]??""} hint="留空沿用默认模型" change={v=>set({models:{...c.models,[t]:v}})}/>)}</div>
  </details>
  <label className="field">上下文档位<select value={c.tier??"32k"} onChange={e=>set({tier:e.target.value as AITier})}>{tiers.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
  <label className="field">生成流程<select value={c.flow??"two-step"} onChange={e=>set({flow:e.target.value as AIConfig["flow"]})}>
   <option value="two-step">两步：先流式写正文，再单独抽取记忆（推荐）</option>
   <option value="single">单步：一次返回 JSON（正文与记忆）</option>
  </select></label>
  <p className="hint">点击生成时，会把设定、相关记忆和近期正文发送到上述接口{c.proxy?"（经书房转发）":""}，可能产生模型费用。请确认服务商可信。</p>
  <div className="row spread"><button className="link" onClick={()=>{set({key:""});toast("密钥已清空")}}>清空密钥</button><button className="primary" onClick={done}>完成</button></div>
 </>
}
