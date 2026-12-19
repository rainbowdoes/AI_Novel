import {test,afterEach} from "node:test";
import assert from "node:assert/strict";
import {defaultAI,modelFor,aiReady,requestBody,providerError,readCompletion,runAI,setHostAI,type AIConfig} from "./ai";

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;setHostAI(null)});
const cfg:AIConfig={...defaultAI,url:"https://llm.example/v1/chat/completions",model:"m-default",key:"sk-test",models:{extract:"m-small"}};
function sse(chunks:string[],signal?:AbortSignal,hang=false){
  const enc=new TextEncoder();let i=0;
  return new Response(new ReadableStream({
    pull(c){
      if(i<chunks.length){c.enqueue(enc.encode(chunks[i++]));return}
      if(!hang){c.close();return}
      return new Promise((_,fail)=>signal?.addEventListener("abort",()=>fail(new DOMException("aborted","AbortError"))));
    }
  }),{headers:{"content-type":"text/event-stream"}});
}
const delta=(s:string)=>"data: "+JSON.stringify({choices:[{delta:{content:s}}]})+"\n\n";

test("按任务选模型，宿主密钥也算就绪",()=>{
  assert.equal(modelFor(cfg,"extract"),"m-small");
  assert.equal(modelFor(cfg,"write"),"m-default");
  assert.equal(aiReady({...cfg,key:""}),false);
  setHostAI({hasKey:true,model:"host-model"});
  assert.equal(aiReady({...cfg,key:"",model:""}),true);
  assert.equal(aiReady({...defaultAI,proxy:true}),true);
  const body=requestBody(cfg,{task:"extract",system:"S",user:"U",json:true,temperature:.2},true);
  assert.deepEqual(body,{model:"m-small",messages:[{role:"system",content:"S"},{role:"user",content:"U"}],stream:true,temperature:.2,response_format:{type:"json_object"}});
});

test("服务商错误转成可操作的提示",()=>{
  assert.match(providerError(401,'{"error":{"message":"bad key"}}').message,/生成失败（401）请检查密钥：bad key/);
  assert.match(providerError(400,'{"error":{"message":"maximum context length exceeded"}}').message,/调低上下文档位/);
  assert.match(providerError(402,"").message,/余额不足/);
});

test("解析 SSE 流与普通 JSON",async()=>{
  const seen:string[]=[];
  const text=await readCompletion(sse([delta("雾"),"data: {bad json}\n\n",delta("港")+"data: [DONE]\n\n"]),s=>seen.push(s));
  assert.equal(text,"雾港");assert.deepEqual(seen,["雾","雾港"]);
  const plain=await readCompletion(Response.json({choices:[{message:{content:"整段"}}]}),()=>{});
  assert.equal(plain,"整段");
  await assert.rejects(()=>readCompletion(sse(['data: {"error":{"message":"overloaded"}}\n\n']),()=>{}),/生成中断：overloaded/);
});

test("503 自动重试，401 直接报错且不带凭据",async()=>{
  const calls:RequestInit[]=[];
  globalThis.fetch=(async(_u:string,init:RequestInit)=>{
    calls.push(init);
    return calls.length===1?new Response("busy",{status:503,headers:{"retry-after":"0.01"}}):sse([delta("好")]);
  }) as typeof fetch;
  const r=await runAI(cfg,{task:"write",user:"写"},()=>{},new AbortController().signal);
  assert.deepEqual(r,{text:"好",stopped:false});assert.equal(calls.length,2);
  assert.equal(calls[0].credentials,"omit");
  assert.equal((calls[0].headers as Record<string,string>).Authorization,"Bearer sk-test");
  globalThis.fetch=(async()=>new Response('{"error":{"message":"nope"}}',{status:401})) as unknown as typeof fetch;
  await assert.rejects(()=>runAI(cfg,{task:"write",user:"写"},()=>{},new AbortController().signal),/401/);
});

test("书房代理不发送密钥；停止生成保留已写部分",async()=>{
  let url="",headers:Record<string,string>={};
  const c=new AbortController();
  globalThis.fetch=(async(u:string,init:RequestInit)=>{url=u;headers=init.headers as Record<string,string>;return sse([delta("前半段")],init.signal!,true)}) as typeof fetch;
  const run=runAI({...cfg,proxy:true},{task:"write",user:"写"},s=>{if(s==="前半段")setTimeout(()=>c.abort(),5)},c.signal);
  assert.deepEqual(await run,{text:"前半段",stopped:true});
  assert.equal(url,"/api/ai");assert.equal(headers["X-Qiye"],"ai");assert.equal(headers.Authorization,undefined);
});
