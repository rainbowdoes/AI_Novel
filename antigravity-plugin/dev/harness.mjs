// Local preview harness for the 栖页 MCP App (no Antigravity needed).
//
//   node antigravity-plugin/dev/harness.mjs [--port 4100] [--qiye http://127.0.0.1:3000]
//
// Serves a tiny MCP Apps host page that loads ui://qiye/app.html into a
// sandboxed iframe (scripts only: opaque origin, no storage, like Antigravity)
// and forwards the view's tools/call to a spawned copy of the plugin server.
// Without --qiye it also fakes a minimal book server so the page can load.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg("--port", 4100));
const fake = !arg("--qiye");
const qiye = arg("--qiye", "http://127.0.0.1:" + port);
const sandboxHome = mkdtempSync(path.join(tmpdir(), "qiye-harness-"));

const mcp = spawn(process.execPath, [path.join(here, "..", "qiye", "server", "index.mjs")], {
  env: {
    ...process.env, QIYE_URL: qiye, PLUGIN_DATA: path.join(sandboxHome, "data"), HOME: sandboxHome,
    // Fake model endpoint served below; the plugin holds the key (hasKey: true) and no default model.
    QIYE_AI_URL: "http://127.0.0.1:" + port + "/v1/chat/completions", QIYE_AI_KEY: "sk-harness", QIYE_AI_MODEL: ""
  },
  stdio: ["pipe", "pipe", "inherit"]
});
let buf = "", next = 1;
const waiting = new Map();
mcp.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    waiting.get(m.id)?.(m); waiting.delete(m.id);
  }
});
const rpc = (method, params) => new Promise((ok) => { const id = next++; waiting.set(id, ok); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } }, clientInfo: { name: "harness", version: "0" } });

const saved = new Map();
const host = `<!doctype html><meta charset=utf-8><title>qiye harness</title>
<style>body{margin:0;display:grid;grid-template-columns:1fr 340px;height:100vh;font:12px monospace}iframe{border:0;width:100%;height:100%}pre{margin:0;overflow:auto;background:#111;color:#9f9;padding:8px}</style>
<iframe id=f sandbox="allow-scripts allow-forms allow-popups allow-modals"></iframe><pre id=log></pre>
<script>
const log=(...a)=>{document.getElementById('log').textContent+=a.join(' ')+'\\n'};
const f=document.getElementById('f');
const toolInput=${JSON.stringify(JSON.parse(arg("--input", "{}")))};
const post=m=>f.contentWindow.postMessage(m,'*');
addEventListener('message',async e=>{
  if(e.source!==f.contentWindow)return;const m=e.data;if(!m||m.jsonrpc!=='2.0')return;
  if(m.method&&m.id===undefined){log('notify',m.method);if(m.method==='ui/notifications/initialized')post({jsonrpc:'2.0',method:'ui/notifications/tool-input',params:{arguments:toolInput}});return}
  if(!m.method)return;
  if(m.method==='ui/initialize'){post({jsonrpc:'2.0',id:m.id,result:{protocolVersion:m.params.protocolVersion,hostInfo:{name:'harness',version:'0'},hostCapabilities:{serverTools:{},serverResources:{}},hostContext:{theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',displayMode:'inline',platform:'desktop'}}});log('ui/initialize');return}
  if(m.method==='tools/call'){
    const r=await fetch('/rpc',{method:'POST',body:JSON.stringify({method:m.method,params:m.params})}).then(r=>r.json());
    const sc=r.result&&r.result.structuredContent;
    log('call',m.params.name,(m.params.arguments.path||m.params.arguments.name||''),r.result&&r.result.isError?'ERROR '+r.result.content[0].text:(sc&&sc.status!==undefined?sc.status:sc&&sc.path?sc.path:'ok'));
    post({jsonrpc:'2.0',id:m.id,...(r.error?{error:r.error}:{result:r.result})});return}
  log('unsupported',m.method);post({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'unsupported'}});
});
fetch('/rpc',{method:'POST',body:JSON.stringify({method:'resources/read',params:{uri:'ui://qiye/app.html'}})}).then(r=>r.json()).then(r=>{f.srcdoc=r.result.contents[0].text;log('loaded view',r.result.contents[0].text.length,'bytes')});
</script>`;

const books = new Map();
const trace = [];

// ---- fake Chat Completions endpoint (streams prose; JSON for extraction/audit requests)
const PROSE = ["第四章 雾中来客", "", "傍晚的雾从港口漫上来，邮局的玻璃门蒙了一层水汽。", "她把信封举到灯下，看见邮戳上的日期比今天早了整整七年。", "门外有人敲了三下，停一停，又敲了两下，正是父亲当年约好的暗号。"].join("\n");
const EXTRACT = { summary: "雾夜里，叶小满收到一封迟到七年的信，门外响起父亲约定的暗号。", notes: [
  { kind: "事件", key: "迟到七年的信", value: "邮戳日期比今天早七年", quote: "她把信封举到灯下,看见邮戳上的日期比今天早了整整七年" },
  { kind: "伏笔", key: "敲门暗号", value: "三下停顿再两下，是父亲当年约定的暗号", stage: "埋设", quote: "门外有人敲了三下，停一停，又敲了两下" }
] };
const AUDIT = { summary: "整体衔接自然，暗号出现略突然。", issues: [
  { quote: "门外有人敲了三下，停一停，又敲了两下", severity: "建议", reason: "暗号此前未铺垫", fix: "前文补一句父亲提过暗号" }
] };
async function fakeAI(req, res, body) {
  const v = JSON.parse(body);
  const json = v.response_format?.type === "json_object";
  const kind = !json ? "write" : v.messages.some((m) => m.role === "system") ? "extract" : "audit";
  trace.push({ ai: kind, model: v.model, auth: req.headers.authorization, stream: v.stream, temperature: v.temperature });
  if (req.headers.authorization !== "Bearer sk-harness") { res.writeHead(401, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "bad key" } })); }
  const text = kind === "write" ? PROSE : JSON.stringify(kind === "audit" ? AUDIT : EXTRACT);
  res.writeHead(200, { "content-type": "text/event-stream" });
  const step = Math.ceil(text.length / 8);
  for (let i = 0; i < text.length; i += step) {
    res.write("data: " + JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + step) } }] }) + "\n\n");
    await new Promise((r) => setTimeout(r, 120));
  }
  res.write("data: [DONE]\n\n"); res.end();
}
createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString("utf8");
  const url = new URL(req.url, "http://x");
  const json = (v, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
  if (url.pathname === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(host); }
  if (url.pathname === "/rpc") { const m = JSON.parse(body); return json(await rpc(m.method, m.params)); }
  if (url.pathname === "/saved") return json([...saved.keys()]);
  if (url.pathname === "/trace") return json(trace);
  if (url.pathname === "/v1/chat/completions") return fakeAI(req, res, body);
  if (url.pathname.startsWith("/api/")) trace.push({ method: req.method, path: req.url, xqiye: req.headers["x-qiye"] ?? null, body: body.slice(0, 200) });
  if (!fake) { res.writeHead(404); return res.end(); }
  // Minimal fake book server.
  if (url.pathname === "/api/books" && req.method === "GET") {
    const id = url.searchParams.get("id");
    if (!id) return json({ cards: [...books.values()].map((b) => ({ id: b.id, title: b.title, genre: b.genre, rev: b.rev, updated: 0, total: b.ids.length })) });
    const b = books.get(id);
    return b ? json({ book: b, rev: b.rev, updated: 0, cards: [] }) : json({ error: "not found" }, 404);
  }
  if (url.pathname === "/api/books" && req.method === "POST") {
    const b = JSON.parse(body); b.rev = (books.get(b.id)?.rev ?? 0) + 1; books.set(b.id, b);
    return json({ rev: b.rev, updated: Date.now() });
  }
  if (url.pathname === "/api/director" && req.method === "GET") return json({ entries: [], rev: Number(url.searchParams.get("rev")), pending: [] });
  if (url.pathname === "/api/reading" && req.method === "POST") {
    if (req.headers["x-qiye"] !== "reading") return json({ error: "请求来源无效" }, 403);
    const v = JSON.parse(body); const b = books.get(v.id);
    if (!b) return json({ error: "找不到这本书" }, 400);
    Object.assign(b, { pos: v.pos, read: v.read, marks: v.marks }); return json({ ok: true });
  }
  json({ error: "harness: " + url.pathname + " not faked" }, 404);
}).listen(port, "127.0.0.1", () => console.log("qiye harness on http://127.0.0.1:" + port + " (book server " + qiye + ")"));
