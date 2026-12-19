#!/usr/bin/env node
// 栖页 (Qiye) MCP App server for Antigravity.
//
// Dependency-free stdio MCP server (newline-delimited JSON-RPC 2.0). It hosts the
// 栖页 web frontend as a `ui://` MCP App and gives the sandboxed iframe
// everything it cannot do itself: talk to the book server, call the model,
// persist storage and save exported files. The iframe has no network access;
// every request goes through `tools/call` on this process.

import { readFile, writeFile, mkdir, rename, open } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const VERSION = "1.0.0";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PLUGIN_ROOT && existsSync(path.join(process.env.PLUGIN_ROOT, "ui")) ? process.env.PLUGIN_ROOT : path.resolve(HERE, "..");
const UI_URI = "ui://qiye/app.html";
const UI_MIME = "text/html;profile=mcp-app";
const UI_EXT = "io.modelcontextprotocol/ui";
const AGY_EXT = "com.google.antigravity/ui";
const DEFAULT_AI_URL = "https://api.deepseek.com/v1/chat/completions";

/** Raw bytes per chunk. Base64 grows it to 512 KiB, well under the 1 MiB result cap. */
export const CHUNK_BYTES = 384 * 1024;
/** Results whose JSON exceeds this are parked and fetched with `qiye_chunk`. */
export const INLINE_LIMIT = 600 * 1024;
const PARK_TTL = 10 * 60 * 1000;
const HTTP_TIMEOUT = 120 * 1000;

// ---------------------------------------------------------------- configuration

const env = (k) => { const v = (process.env[k] ?? "").trim(); return v && !/^\$\{[A-Z_]+\}$/.test(v) ? v : ""; };
const dataDir = () => env("PLUGIN_DATA") || path.join(homedir(), ".qiye-plugin");
const stripSlash = (s) => s.replace(/\/+$/, "");

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return fallback; }
}
async function writeJSON(file, value, mode) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  await writeFile(tmp, JSON.stringify(value), mode ? { mode } : undefined);
  await rename(tmp, file);
}

/** Optional `${PLUGIN_DATA}/settings.json` lets users set what the install dialog does not ask for. */
async function settings() {
  const file = path.join(dataDir(), "settings.json");
  const s = await readJSON(file, {});
  return s && typeof s === "object" ? s : {};
}
async function config() {
  const s = await settings();
  const pick = (k) => env(k) || (typeof s[k] === "string" ? s[k].trim() : "");
  return {
    qiyeUrl: stripSlash(pick("QIYE_URL") || "http://127.0.0.1:3000"),
    password: (typeof s.QIYE_PASSWORD_UI === "string" && s.QIYE_PASSWORD_UI) || pick("QIYE_PASSWORD"),
    aiUrl: pick("QIYE_AI_URL") || DEFAULT_AI_URL,
    aiModel: pick("QIYE_AI_MODEL"),
    aiKey: pick("QIYE_AI_KEY")
  };
}

// ---------------------------------------------------------------- JSON-RPC plumbing

let clientUI = false; // client advertised io.modelcontextprotocol/ui
let protocolVersion = "2025-06-18";
const inflight = new Map(); // request id -> AbortController

function send(msg) { process.stdout.write(JSON.stringify(msg) + "\n"); }
function reply(id, result) { send({ jsonrpc: "2.0", id, result }); }
function fail(id, code, message, data) { send({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } }); }

class ToolError extends Error {}

// ---------------------------------------------------------------- large payloads

const parked = new Map(); // id -> {parts: string[], at}
const uploads = new Map(); // id -> {parts: Buffer[], at}

function sweep() {
  const now = Date.now();
  for (const [k, v] of parked) if (now - v.at > PARK_TTL) parked.delete(k);
  for (const [k, v] of uploads) if (now - v.at > PARK_TTL) uploads.delete(k);
  for (const [k, v] of jobs) if (v.done && now - v.at > PARK_TTL) jobs.delete(k);
}
setInterval(sweep, 60 * 1000).unref();

/** Split a payload into base64 parts that each fit comfortably in one tool result. */
export function park(buf) {
  const parts = [];
  for (let i = 0; i < buf.length; i += CHUNK_BYTES) parts.push(buf.subarray(i, i + CHUNK_BYTES).toString("base64"));
  if (!parts.length) parts.push("");
  const id = randomUUID();
  parked.set(id, { parts, at: Date.now(), bytes: buf.length });
  return { chunked: true, id, total: parts.length, bytes: buf.length };
}

/** Wrap a structured result; park it when it is too large to return inline. */
function result(value, summary) {
  const json = JSON.stringify(value);
  const bytes = Buffer.byteLength(json);
  const payload = bytes > INLINE_LIMIT ? park(Buffer.from(json)) : value;
  return {
    content: [{ type: "text", text: summary ?? (payload === value ? json : JSON.stringify(payload)) }],
    structuredContent: payload
  };
}

// ---------------------------------------------------------------- book server proxy

function allowedPath(p) {
  if (typeof p !== "string" || !p.startsWith("/")) return false;
  if (p.includes("\\") || /(^|\/)\.\.?(\/|$|\?)/.test(p.split("#")[0]) || /%2e|%2f|%5c/i.test(p.split("?")[0])) return false;
  const bare = p.split(/[?#]/)[0];
  return bare.startsWith("/api/") || bare === "/mcp";
}

function authHeader(password) {
  return password ? "Basic " + Buffer.from("author:" + password).toString("base64") : "";
}

const FORBIDDEN_HEADERS = new Set(["host", "cookie", "origin", "referer", "authorization", "content-length", "connection", "transfer-encoding", "accept-encoding"]);

async function qiyeHttp(args, signal) {
  const method = String(args.method || "GET").toUpperCase();
  if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method)) throw new ToolError("不支持的请求方法：" + method);
  const p = args.path;
  if (!allowedPath(p)) throw new ToolError("只允许访问书房的 /api/ 接口或 /mcp：" + String(p).slice(0, 120));
  const cfg = await config();
  const url = cfg.qiyeUrl + p;
  const headers = {};
  for (const [k, v] of Object.entries(args.headers && typeof args.headers === "object" ? args.headers : {})) {
    if (typeof v === "string" && !FORBIDDEN_HEADERS.has(k.toLowerCase())) headers[k] = v;
  }
  const auth = authHeader(cfg.password);
  if (auth) headers.Authorization = auth;
  let body;
  if (typeof args.body === "string" && method !== "GET" && method !== "HEAD") body = args.body;
  if (typeof args.bodyBase64 === "string" && method !== "GET" && method !== "HEAD") body = Buffer.from(args.bodyBase64, "base64");
  // No Origin header: the book server only rejects writes whose Origin differs from its own.
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, HTTP_TIMEOUT);
  let res;
  try {
    res = await fetch(url, { method, headers, body, redirect: "manual", signal: ctl.signal });
  } catch (e) {
    if (signal?.aborted) throw new ToolError("请求已取消");
    throw new ToolError("无法连接书房（" + cfg.qiyeUrl + "）：" + (e?.cause?.code || e?.message || e) + "。请确认已运行 npm run dev，或在插件设置中修改 QIYE_URL。");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const outHeaders = {};
  for (const k of ["content-type", "retry-after", "www-authenticate", "content-disposition"]) {
    const v = res.headers.get(k);
    if (v) outHeaders[k] = v;
  }
  const status = res.status;
  if (buf.length <= CHUNK_BYTES) {
    const text = buf.toString("utf8");
    // Keep binary-safe: fall back to base64 when the body is not valid UTF-8.
    if (Buffer.from(text, "utf8").equals(buf)) return { status, headers: outHeaders, body: text };
    return { status, headers: outHeaders, bodyBase64: buf.toString("base64") };
  }
  return { status, headers: outHeaders, body: park(buf) };
}

// ---------------------------------------------------------------- AI jobs

const jobs = new Map(); // id -> {text, done, error, ctl, at}
const retriable = (s) => s === 429 || s === 500 || s === 502 || s === 503 || s === 504;
const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); no(new Error("aborted")); }, { once: true });
});

function sameEndpoint(a, b) {
  try { const x = new URL(a), y = new URL(b); return x.origin === y.origin && stripSlash(x.pathname) === stripSlash(y.pathname); } catch { return false; }
}

/** Decide where the request goes and which key it carries. The env key never leaves for another endpoint. */
export async function resolveAI(cfgIn) {
  const cfg = await config();
  const c = cfgIn && typeof cfgIn === "object" ? cfgIn : {};
  if (c.proxy) {
    const headers = { "Content-Type": "application/json", "X-Qiye": "ai" };
    const auth = authHeader(cfg.password);
    if (auth) headers.Authorization = auth;
    return { url: cfg.qiyeUrl + "/api/ai", headers, model: cfg.aiModel };
  }
  const url = (typeof c.url === "string" && c.url.trim()) || cfg.aiUrl;
  if (!/^https?:\/\/[^/]+\/.+/.test(url)) throw new ToolError("请填写完整的接口地址");
  if (/^http:/.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(url)) throw new ToolError("请使用 HTTPS 接口地址");
  let key = typeof c.key === "string" ? c.key.trim() : "";
  if (!key && cfg.aiKey && sameEndpoint(url, cfg.aiUrl)) key = cfg.aiKey;
  if (!key) throw new ToolError(cfg.aiKey ? "插件密钥只用于 " + cfg.aiUrl + "，当前接口请在 AI 设置中填写密钥" : "请在 AI 设置中填写 API 密钥，或在插件配置中设置 QIYE_AI_KEY");
  return { url, headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, model: cfg.aiModel };
}

async function runJob(job, target, body) {
  const signal = job.ctl.signal;
  try {
    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(target.url, { method: "POST", headers: target.headers, body: JSON.stringify(body), redirect: "error", signal });
      if (res.ok) break;
      const text = await res.text().catch(() => "");
      if (attempt < 2 && retriable(res.status)) {
        const after = Number(res.headers.get("retry-after"));
        job.retries = attempt + 1;
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 20) * 1000 : 1000 * 3 ** attempt, signal);
        continue;
      }
      job.error = { status: res.status, body: text.slice(0, 4000) };
      return;
    }
    const type = res.headers.get("content-type") || "";
    if (!type.includes("event-stream") || !res.body) {
      const raw = await res.text();
      try {
        const v = JSON.parse(raw);
        if (v?.error) { job.error = { status: res.status, body: raw.slice(0, 4000) }; return; }
        job.text = v?.choices?.[0]?.message?.content ?? "";
      } catch { job.error = { message: "接口返回的不是聊天补全格式" }; }
      return;
    }
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        let v;
        try { v = JSON.parse(data); } catch { continue; }
        if (v?.error) { job.error = { message: "生成中断：" + (v.error.message || "服务商返回错误") }; return; }
        const piece = v?.choices?.[0]?.delta?.content;
        if (piece) job.text += piece;
      }
    }
  } catch (e) {
    if (!signal.aborted) job.error = { message: "连接模型失败：" + (e?.cause?.code || e?.message || String(e)) };
  } finally {
    job.done = true;
    job.at = Date.now();
  }
}

async function aiStart(args) {
  const target = await resolveAI(args.config);
  const body = args.body && typeof args.body === "object" ? { ...args.body } : null;
  if (!body || !Array.isArray(body.messages)) throw new ToolError("缺少请求内容");
  if (!body.model) body.model = target.model;
  if (!body.model && !args.config?.proxy) throw new ToolError("请在 AI 设置中填写模型名称");
  body.stream = true;
  const id = randomUUID();
  const job = { text: "", done: false, error: null, ctl: new AbortController(), at: Date.now(), retries: 0 };
  jobs.set(id, job);
  void runJob(job, target, body);
  return { job: id };
}

function aiPoll(args) {
  const job = jobs.get(String(args.job));
  if (!job) throw new ToolError("生成任务不存在或已过期");
  const since = Math.max(0, Number(args.since) || 0);
  const delta = job.text.slice(since);
  const out = { delta, length: job.text.length, done: job.done, ...(job.error ? { error: job.error } : {}), ...(job.retries ? { retries: job.retries } : {}) };
  if (job.done && since + delta.length >= job.text.length) job.at = Date.now();
  return out;
}

function aiCancel(args) {
  const job = jobs.get(String(args.job));
  if (job) { job.ctl.abort(); job.done = true; job.at = Date.now(); }
  return { cancelled: !!job };
}

// ---------------------------------------------------------------- storage

const kvFile = () => path.join(dataDir(), "storage.json");
let kvCache = null;
let kvWrite = Promise.resolve();
async function kvLoad() {
  if (!kvCache) {
    const v = await readJSON(kvFile(), {});
    kvCache = { local: v.local && typeof v.local === "object" ? v.local : {}, session: v.session && typeof v.session === "object" ? v.session : {} };
  }
  return kvCache;
}
async function kvGet() {
  const kv = await kvLoad();
  return { local: kv.local, session: kv.session };
}
async function kvSet(args) {
  const kv = await kvLoad();
  for (const scope of ["local", "session"]) {
    const patch = args[scope];
    if (!patch || typeof patch !== "object") continue;
    if (patch.clear) kv[scope] = {};
    for (const [k, v] of Object.entries(patch.set || {})) if (typeof v === "string") kv[scope][k] = v;
    for (const k of patch.remove || []) delete kv[scope][k];
  }
  const snapshot = JSON.parse(JSON.stringify(kv));
  kvWrite = kvWrite.then(() => writeJSON(kvFile(), snapshot, 0o600)).catch(() => {});
  await kvWrite;
  return { ok: true };
}

async function setPassword(args) {
  const file = path.join(dataDir(), "settings.json");
  const s = await settings();
  const pw = typeof args.password === "string" ? args.password : "";
  if (pw) s.QIYE_PASSWORD_UI = pw; else delete s.QIYE_PASSWORD_UI;
  await writeJSON(file, s, 0o600);
  return { ok: true, saved: !!pw };
}

// ---------------------------------------------------------------- downloads

export function sanitizeName(name) {
  let s = String(name ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "").trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = "_" + s;
  if (!s) s = "qiye-export";
  while (Buffer.byteLength(s) > 200) {
    const ext = path.extname(s);
    const base = s.slice(0, s.length - ext.length);
    s = base.slice(0, Math.max(1, base.length - 8)) + ext;
  }
  return s;
}

async function saveFile(args) {
  const dir = path.join(homedir(), "Downloads", "Qiye");
  await mkdir(dir, { recursive: true });
  const name = sanitizeName(args.name);
  let data;
  if (typeof args.base64 === "string") data = Buffer.from(args.base64, "base64");
  else if (typeof args.text === "string") data = Buffer.from(args.text, "utf8");
  else throw new ToolError("缺少文件内容");
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let n = 0; n < 1000; n++) {
    const file = path.join(dir, n ? base + " (" + n + ")" + ext : name);
    try {
      const fh = await open(file, "wx", 0o644);
      try { await fh.writeFile(data); } finally { await fh.close(); }
      return { path: file, bytes: data.length };
    } catch (e) { if (e?.code !== "EEXIST") throw e; }
  }
  throw new ToolError("同名文件过多，请清理 " + dir);
}

// ---------------------------------------------------------------- tools

const appOnly = { ui: { visibility: ["app"] } };
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: "qiye_open",
    title: "打开栖页书房",
    description: "Open the 栖页 (Qiye) novel-writing studio UI in the Antigravity side panel. Use when the user wants to read, write, review or manage their 栖页 books visually. Optionally focus a book by id.",
    inputSchema: obj({ book: { type: "string", description: "Optional book id to open first." } }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: UI_URI },
      "ui/resourceUri": UI_URI,
      [AGY_EXT]: { entrypoints: [{ type: "aux_pane", title: "栖页书房" }, { type: "global", title: "栖页书房" }] }
    }
  },
  {
    name: "qiye_http",
    description: "App-only: forward a request from the 栖页 view to the book server (/api/* or /mcp only).",
    inputSchema: obj({
      method: { type: "string" }, path: { type: "string" },
      headers: { type: "object", additionalProperties: { type: "string" } },
      body: { type: "string" }, bodyBase64: { type: "string" }
    }, ["path"]),
    _meta: appOnly
  },
  {
    name: "qiye_chunk",
    description: "App-only: fetch one base64 part of a large parked result ({chunked:true,id,total}).",
    inputSchema: obj({ id: { type: "string" }, index: { type: "integer", minimum: 0 } }, ["id", "index"]),
    _meta: appOnly
  },
  {
    name: "qiye_upload",
    description: "App-only: append one base64 part of large tool arguments. Then call the target tool with {\"__upload\": id}.",
    inputSchema: obj({ id: { type: "string" }, data: { type: "string" } }, ["data"]),
    _meta: appOnly
  },
  {
    name: "qiye_ai_start",
    description: "App-only: start a streaming Chat Completions job from the server side.",
    inputSchema: obj({
      body: { type: "object", description: "Chat Completions request body (messages, model, temperature...)." },
      config: { type: "object", description: "{url, key, proxy} from the page's AI settings; empty fields fall back to plugin settings." }
    }, ["body"]),
    _meta: appOnly
  },
  {
    name: "qiye_ai_poll",
    description: "App-only: read text generated since `since` characters.",
    inputSchema: obj({ job: { type: "string" }, since: { type: "integer", minimum: 0 } }, ["job"]),
    _meta: appOnly
  },
  {
    name: "qiye_ai_cancel",
    description: "App-only: stop a generation job.",
    inputSchema: obj({ job: { type: "string" } }, ["job"]),
    _meta: appOnly
  },
  {
    name: "qiye_host_info",
    description: "App-only: plugin configuration visible to the view (never includes secrets).",
    inputSchema: obj({}),
    _meta: appOnly
  },
  {
    name: "qiye_kv_get",
    description: "App-only: load persisted localStorage/sessionStorage for the view.",
    inputSchema: obj({}),
    _meta: appOnly
  },
  {
    name: "qiye_kv_set",
    description: "App-only: patch persisted storage. {local?:{set?,remove?,clear?}, session?:{...}}",
    inputSchema: obj({ local: { type: "object" }, session: { type: "object" } }),
    _meta: appOnly
  },
  {
    name: "qiye_set_password",
    description: "App-only: remember the book server password entered in the view (empty clears it).",
    inputSchema: obj({ password: { type: "string" } }),
    _meta: appOnly
  },
  {
    name: "qiye_save_file",
    description: "App-only: save an exported file to ~/Downloads/Qiye and return its path.",
    inputSchema: obj({ name: { type: "string" }, base64: { type: "string" }, text: { type: "string" } }, ["name"]),
    _meta: appOnly
  }
];

const isAppOnly = (t) => t._meta?.ui?.visibility?.length === 1 && t._meta.ui.visibility[0] === "app";

async function probe(cfg) {
  try {
    const headers = {};
    const auth = authHeader(cfg.password);
    if (auth) headers.Authorization = auth;
    const res = await fetch(cfg.qiyeUrl + "/api/books", { headers, signal: AbortSignal.timeout(2500), redirect: "manual" });
    if (res.ok) {
      const v = await res.json().catch(() => null);
      return "书房在线，共 " + (Array.isArray(v?.cards) ? v.cards.length : "?") + " 部作品。";
    }
    if (res.status === 401) return "书房需要密码：在面板中输入，或配置 QIYE_PASSWORD。";
    return "书房返回 HTTP " + res.status + "。";
  } catch (e) {
    return "暂时连不上书房（" + (e?.cause?.code || e?.name || "错误") + "）。本地使用请先在仓库运行 npm run dev。";
  }
}

async function callTool(name, rawArgs, signal) {
  let args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  if (typeof args.__upload === "string") {
    const up = uploads.get(args.__upload);
    if (!up) throw new ToolError("上传内容不存在或已过期");
    uploads.delete(args.__upload);
    try { args = JSON.parse(Buffer.concat(up.parts).toString("utf8")); } catch { throw new ToolError("上传内容不完整"); }
  }
  switch (name) {
    case "qiye_open": {
      const cfg = await config();
      const book = typeof args.book === "string" && args.book.trim() ? args.book.trim() : "";
      const status = await probe(cfg);
      const text = [
        "已打开栖页书房" + (book ? "（作品 " + book + "）" : "") + "。",
        "书房地址：" + cfg.qiyeUrl + "。" + status,
        "智能体如需直接读写作品，可连接书房自带的 MCP 服务：" + cfg.qiyeUrl + "/mcp。"
      ].join("\n");
      return { content: [{ type: "text", text }], structuredContent: { qiyeUrl: cfg.qiyeUrl, book: book || null } };
    }
    case "qiye_http": return result(await qiyeHttp(args, signal));
    case "qiye_chunk": {
      const p = parked.get(String(args.id));
      const i = Number(args.index);
      if (!p || !Number.isInteger(i) || i < 0 || i >= p.parts.length) throw new ToolError("分片不存在或已过期");
      const data = p.parts[i];
      if (i === p.parts.length - 1) parked.delete(String(args.id)); else p.at = Date.now();
      return { content: [{ type: "text", text: "part " + (i + 1) + "/" + p.parts.length }], structuredContent: { index: i, total: p.parts.length, data } };
    }
    case "qiye_upload": {
      if (typeof args.data !== "string") throw new ToolError("缺少分片内容");
      const id = typeof args.id === "string" && args.id ? args.id : randomUUID();
      const up = uploads.get(id) ?? { parts: [], at: 0 };
      if (args.id && !uploads.has(id)) throw new ToolError("上传任务不存在或已过期");
      up.parts.push(Buffer.from(args.data, "base64"));
      up.at = Date.now();
      uploads.set(id, up);
      return result({ id, parts: up.parts.length });
    }
    case "qiye_ai_start": return result(await aiStart(args));
    case "qiye_ai_poll": return result(aiPoll(args));
    case "qiye_ai_cancel": return result(aiCancel(args));
    case "qiye_host_info": {
      const cfg = await config();
      return result({ qiyeUrl: cfg.qiyeUrl, version: VERSION, hasPassword: !!cfg.password, ai: { url: cfg.aiUrl, model: cfg.aiModel, hasKey: !!cfg.aiKey } });
    }
    case "qiye_kv_get": return result(await kvGet(), "storage loaded");
    case "qiye_kv_set": return result(await kvSet(args));
    case "qiye_set_password": return result(await setPassword(args));
    case "qiye_save_file": {
      const r = await saveFile(args);
      return result(r, "已保存到 " + r.path);
    }
    default: throw new ToolError("未知工具：" + name);
  }
}

// ---------------------------------------------------------------- dispatcher

async function uiHtml() {
  const file = path.join(ROOT, "ui", "app.html");
  try { return await readFile(file, "utf8"); } catch {
    return "<!doctype html><meta charset=utf-8><body style=\"font:14px sans-serif;padding:24px\">栖页界面尚未构建。请在仓库运行 <code>npm run plugin:build</code>。</body>";
  }
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  if (!method) return; // a response to something we never send
  if (!isRequest) {
    if (method === "notifications/cancelled") inflight.get(params?.requestId)?.abort();
    return;
  }
  try {
    switch (method) {
      case "initialize": {
        const caps = params?.capabilities ?? {};
        clientUI = !!(caps.extensions && caps.extensions[UI_EXT]);
        if (typeof params?.protocolVersion === "string") protocolVersion = params.protocolVersion;
        return reply(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            ...(clientUI ? { extensions: { [UI_EXT]: { mimeTypes: [UI_MIME] } } } : {})
          },
          serverInfo: { name: "qiye", title: "栖页", version: VERSION },
          instructions: "栖页 (Qiye) is an AI-assisted Chinese web-novel studio. Call qiye_open to show the studio UI. The book server also exposes its own MCP endpoint at <QIYE_URL>/mcp for reading and drafting chapters."
        });
      }
      case "ping": return reply(id, {});
      case "tools/list":
        return reply(id, { tools: clientUI ? TOOLS : TOOLS.filter((t) => !isAppOnly(t)) });
      case "tools/call": {
        const ctl = new AbortController();
        inflight.set(id, ctl);
        try {
          return reply(id, await callTool(params?.name, params?.arguments, ctl.signal));
        } catch (e) {
          if (e instanceof ToolError) return reply(id, { content: [{ type: "text", text: e.message }], isError: true });
          return reply(id, { content: [{ type: "text", text: "插件内部错误：" + (e?.message || String(e)) }], isError: true });
        } finally { inflight.delete(id); }
      }
      case "resources/list":
        return reply(id, { resources: [{ uri: UI_URI, name: "qiye-app", title: "栖页书房", mimeType: UI_MIME }] });
      case "resources/templates/list": return reply(id, { resourceTemplates: [] });
      case "resources/read": {
        if (params?.uri !== UI_URI) return fail(id, -32002, "Resource not found", { uri: params?.uri });
        return reply(id, {
          contents: [{
            uri: UI_URI,
            mimeType: UI_MIME,
            text: await uiHtml(),
            _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, permissions: { clipboardWrite: {} }, prefersBorder: false } }
          }]
        });
      }
      case "prompts/list": return reply(id, { prompts: [] });
      case "logging/setLevel": return reply(id, {});
      default: return fail(id, -32601, "Method not found: " + method);
    }
  } catch (e) {
    return fail(id, -32603, e?.message || String(e));
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return fail(null, -32700, "Parse error"); }
  for (const m of Array.isArray(msg) ? msg : [msg]) void handle(m);
});
rl.on("close", () => process.exit(0));
process.on("unhandledRejection", (e) => { process.stderr.write("[qiye] " + (e?.stack || e) + "\n"); });
