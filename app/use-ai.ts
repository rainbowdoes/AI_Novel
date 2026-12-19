"use client";
import {useEffect,useRef,useState} from "react";
import {aiReady,defaultAI,hostAI,runAI,type AIConfig,type AIRequest,type AITask} from "../lib/ai";

export type Ask=(req:AIRequest,onDelta?:(full:string)=>void)=>Promise<{text:string;stopped:boolean}>;
const saved="qiye-ai";

/**
 * Shared model access for the page. Settings (never the key) persist in localStorage;
 * one session at a time owns the abort controller so "停止生成" stops every parallel call.
 */
export function useAI(){
 const [cfg,setState]=useState<AIConfig>(defaultAI),[busy,setBusy]=useState(false);
 const ctrl=useRef<AbortController|null>(null);
 useEffect(()=>{
  try{
   const v=JSON.parse(localStorage.getItem(saved)||"null") as Partial<AIConfig>|null;
   if(v&&typeof v==="object")setState(c=>({...c,...v,key:""}));
  }catch{/* ignore broken settings */}
 },[]);
 function setCfg(next:AIConfig){
  setState(next);
  const {key:_key,...rest}=next;
  try{localStorage.setItem(saved,JSON.stringify(rest))}catch{/* storage may be unavailable */}
 }
 async function session<T>(fn:(ask:Ask)=>Promise<T>):Promise<T>{
  if(ctrl.current)throw new Error("已有请求正在生成");
  if(!aiReady(cfg))throw new Error("请先完成 AI 设置");
  const c=new AbortController();ctrl.current=c;setBusy(true);
  try{return await fn((req,onDelta)=>runAI(cfg,req,onDelta??(()=>{}),c.signal))}
  finally{ctrl.current=null;setBusy(false)}
 }
 /** Prompt-in, text-out adapter for panels that only need one plain completion. */
const plain=(task:AITask,json=false)=>(prompt:string)=>session(async ask=>{
  const r=await ask({task,user:prompt,...(json?{json,temperature:.3}:{})});
  if(r.stopped)throw new Error("已停止生成");
  return r.text;
 });
 const ready=aiReady(cfg);
 return {cfg,setCfg,busy,ready,session,plain,host:hostAI(),stop:()=>ctrl.current?.abort(),running:ctrl};
}
export type AIState=ReturnType<typeof useAI>;
