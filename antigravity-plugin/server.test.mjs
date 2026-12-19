// Tests for the 栖页 Antigravity plugin MCP server (antigravity-plugin/qiye/server/index.mjs).
// Run: npm run plugin:test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(here, "qiye", "server", "index.mjs");
const PASSWORD = "s3cret";

let home, data, http, base, seen = [];
const big = "章".repeat(1_200_000) + "end"; // ~3.6 MB of UTF-8
let sseMode = "ok", sseHits = 0;

function startHttp() {
  return new Promise((ok) => {
    http = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString("utf8");
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const authed = req.headers.authorization === "Basic " + Buffer.from("author:" + PASSWORD).toString("base64");
      if (req.url.startsWith("/v1/chat")) {
        sseHits++;
        if (req.headers.authorization !== "Bearer sk-env" && req.headers.authorization !== "Bearer sk-ui") { res.writeHead(401, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "bad key" } })); }
        if (sseMode === "flaky" && sseHits === 1) { res.writeHead(503, { "retry-after": "0" }); return res.end("busy"); }
        if (sseMode === "fail") { res.writeHead(402, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "no balance" } })); }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const parsed = JSON.parse(body);
        const words = ["雾", "港", "来", "信:", parsed.model];
        for (const w of words) {
          res.write("data: " + JSON.stringify({ choices: [{ delta: { content: w } }] }) + "\n\n");
          await new Promise((r) => setTimeout(r, 30));
        }
        res.write("data: [DONE]\n\n");
        return res.end();
      }
      if (!authed) { res.writeHead(401, { "www-authenticate": "Basic realm=\"Qiye\"" }); return res.end("Sign in as author."); }
      if (req.url === "/api/books") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ cards: [{ id: "B1" }] })); }
      if (req.url === "/api/big") { res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }); return res.end(big); }
      if (req.url === "/api/echo") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ length: body.length, tail: body.slice(-20), xq: req.headers["x-qiye"] ?? null, origin: req.headers.origin ?? null })); }
      res.writeHead(404); res.end("nope");
    });
    http.listen(0, "127.0.0.1", () => { base = "http://127.0.0.1:" + http.address().port; ok(); });
  });
}

/** Minimal newline-delimited JSON-RPC client over the server's stdio. */
function client(extraEnv = {}, ui = true) {
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, PLUGIN_DATA: data, QIYE_URL: base, QIYE_PASSWORD: PASSWORD, QIYE_AI_URL: base + "/v1/chat/completions", QIYE_AI_KEY: "sk-env", QIYE_AI_MODEL: "env-model", ...extraEnv },
    stdio: ["pipe", "pipe", "inherit"]
  });
  let buf = "", next = 1;
  const waiting = new Map();
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      const msg = JSON.parse(line);
      waiting.get(msg.id)?.(msg); waiting.delete(msg.id);
    }
  });
  const rpc = (method, params) => new Promise((ok) => { const id = next++; waiting.set(id, ok); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const tool = async (name, args = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.ok(r.result, JSON.stringify(r.error));
    return r.result;
  };
  const ok = async (name, args) => {
    const r = await tool(name, args);
    assert.ok(!r.isError, r.content?.[0]?.text);
    return r.structuredContent;
  };
  const init = () => rpc("initialize", { protocolVersion: "2025-06-18", capabilities: ui ? { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } } : {}, clientInfo: { name: "test", version: "0" } });
  return { child, rpc, tool, ok, init, close: () => child.kill() };
}

async function unpark(c, v) {
  if (!v?.chunked) return v;
  const parts = [];
  for (let i = 0; i < v.total; i++) {
    const r = await c.ok("qiye_chunk", { id: v.id, index: i });
    assert.ok(JSON.stringify(r).length < 1024 * 1024, "chunk must fit 1 MiB");
    parts.push(Buffer.from(r.data, "base64"));
  }
  return Buffer.concat(parts);
}

/** Mirror of the view's bridge: upload large args in base64 parts. */
async function upload(c, args) {
  const bytes = Buffer.from(JSON.stringify(args));
  let id;
  for (let i = 0; i < bytes.length; i += 384 * 1024) {
    const r = await c.ok("qiye_upload", { ...(id ? { id } : {}), data: bytes.subarray(i, i + 384 * 1024).toString("base64") });
    id = r.id;
  }
  return { __upload: id };
}

let c;
before(async () => {
  home = await mkdtemp(path.join(tmpdir(), "qiye-home-"));
  data = path.join(home, "plugin-data");
  await startHttp();
  c = client();
  await c.init();
});
after(async () => { c?.close(); http?.close(); await rm(home, { recursive: true, force: true }); });

test("initialize advertises tools, resources and the ui extension", async () => {
  const r = await c.init();
  assert.equal(r.result.protocolVersion, "2025-06-18");
  assert.ok(r.result.capabilities.tools);
  assert.ok(r.result.capabilities.resources);
  assert.ok(r.result.capabilities.extensions["io.modelcontextprotocol/ui"]);
  assert.deepEqual((await c.rpc("ping")).result, {});
  assert.equal((await c.rpc("nope/method")).error.code, -32601);
});

test("tools/list exposes qiye_open with ui entrypoints and app-only helpers", async () => {
  const { tools } = (await c.rpc("tools/list")).result;
  const open = tools.find((t) => t.name === "qiye_open");
  assert.equal(open._meta.ui.resourceUri, "ui://qiye/app.html");
  assert.deepEqual(open._meta["com.google.antigravity/ui"].entrypoints.map((e) => e.type), ["aux_pane", "global"]);
  assert.equal(open._meta.ui.visibility, undefined);
  for (const name of ["qiye_http", "qiye_chunk", "qiye_upload", "qiye_ai_start", "qiye_ai_poll", "qiye_ai_cancel", "qiye_host_info", "qiye_kv_get", "qiye_kv_set", "qiye_save_file"]) {
    const t = tools.find((x) => x.name === name);
    assert.ok(t, name);
    assert.deepEqual(t._meta.ui.visibility, ["app"], name);
  }
});

test("non-UI clients only see qiye_open, which still answers in plain text", async () => {
  const cli = client({}, false);
  try {
    const r = await cli.init();
    assert.equal(r.result.capabilities.extensions, undefined);
    const { tools } = (await cli.rpc("tools/list")).result;
    assert.deepEqual(tools.map((t) => t.name), ["qiye_open"]);
    const res = await cli.tool("qiye_open", { book: "B1" });
    assert.match(res.content[0].text, /B1/);
    assert.match(res.content[0].text, /书房在线，共 1 部作品/);
    assert.match(res.content[0].text, /\/mcp/);
  } finally { cli.close(); }
});

test("resources/read returns the single-file view with a deny-all CSP", async () => {
  const list = (await c.rpc("resources/list")).result.resources;
  assert.equal(list[0].uri, "ui://qiye/app.html");
  const r = (await c.rpc("resources/read", { uri: "ui://qiye/app.html" })).result.contents[0];
  assert.equal(r.mimeType, "text/html;profile=mcp-app");
  assert.match(r.text, /<html|<body/i);
  assert.ok(r.text.length < 10 * 1024 * 1024);
  assert.deepEqual(r._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  assert.equal((await c.rpc("resources/read", { uri: "ui://other" })).error.code, -32002);
});

test("qiye_http only forwards /api/* and /mcp", async () => {
  for (const p of ["/", "/admin", "http://evil.test/api/x", "//evil.test/api/x", "/api/../secret", "/api/%2e%2e/x", "/mcpx", "api/books"]) {
    const r = await c.tool("qiye_http", { method: "GET", path: p });
    assert.equal(r.isError, true, p);
  }
  const before = seen.length;
  await c.tool("qiye_http", { path: "/etc/passwd" });
  assert.equal(seen.length, before, "rejected paths never reach the server");
});

test("qiye_http adds Basic auth, passes X-Qiye, sends no Origin, drops forbidden headers", async () => {
  const r = await c.ok("qiye_http", { method: "POST", path: "/api/echo", headers: { "Content-Type": "application/json", "X-Qiye": "save", Origin: "https://evil.test", Authorization: "Basic forged" }, body: "{\"a\":1}" });
  assert.equal(r.status, 200);
  const v = JSON.parse(r.body);
  assert.equal(v.xq, "save");
  assert.equal(v.origin, null);
  const last = seen.at(-1);
  assert.equal(last.headers.authorization, "Basic " + Buffer.from("author:" + PASSWORD).toString("base64"));
  assert.equal(r.headers["content-type"], "application/json");
});

test("large responses are chunked and reassemble byte-for-byte", async () => {
  const r = await c.ok("qiye_http", { path: "/api/big" });
  assert.equal(r.status, 200);
  assert.equal(r.body.chunked, true);
  assert.ok(r.body.total >= 9);
  const bytes = await unpark(c, r.body);
  assert.equal(bytes.toString("utf8"), big);
  const again = await c.tool("qiye_chunk", { id: r.body.id, index: 0 });
  assert.equal(again.isError, true, "parked data is released after the last part");
});

test("large request bodies upload in parts", async () => {
  const body = JSON.stringify({ text: big });
  const args = await upload(c, { method: "POST", path: "/api/echo", headers: { "content-type": "application/json", "X-Qiye": "save" }, body });
  const r = await c.ok("qiye_http", args);
  const v = JSON.parse(r.body);
  assert.equal(v.length, body.length);
  assert.equal(v.tail, body.slice(-20));
  assert.equal((await c.tool("qiye_http", args)).isError, true, "uploads are single-use");
});

test("password stored from the view overrides the env password", async () => {
  const cli = client({ QIYE_PASSWORD: "wrong" });
  try {
    await cli.init();
    assert.equal((await cli.ok("qiye_http", { path: "/api/books" })).status, 401);
    await cli.ok("qiye_set_password", { password: PASSWORD });
    assert.equal((await cli.ok("qiye_http", { path: "/api/books" })).status, 200);
    await cli.ok("qiye_set_password", { password: "" });
    assert.equal((await cli.ok("qiye_http", { path: "/api/books" })).status, 401);
  } finally { cli.close(); }
});

test("unreachable book server yields a readable error", async () => {
  const cli = client({ QIYE_URL: "http://127.0.0.1:1" });
  try {
    await cli.init();
    const r = await cli.tool("qiye_http", { path: "/api/books" });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /无法连接书房/);
  } finally { cli.close(); }
});

test("host info never leaks the AI key", async () => {
  const r = await c.ok("qiye_host_info");
  assert.equal(r.qiyeUrl, base);
  assert.deepEqual(r.ai, { url: base + "/v1/chat/completions", model: "env-model", hasKey: true });
  assert.ok(!JSON.stringify(r).includes("sk-env"));
  assert.ok(!JSON.stringify(r).includes(PASSWORD));
});

async function runJob(args) {
  const { job } = await c.ok("qiye_ai_start", args);
  let text = "", polls = 0;
  for (;;) {
    const r = await c.ok("qiye_ai_poll", { job, since: text.length });
    text += r.delta; polls++;
    if (r.error) return { error: r.error, text, polls };
    if (r.done && r.length === text.length) return { text, polls };
    await new Promise((ok) => setTimeout(ok, 20));
  }
}
const msgBody = { model: "", messages: [{ role: "user", content: "hi" }], stream: true };

test("AI job streams SSE with the env key and default model", async () => {
  sseMode = "ok";
  const r = await runJob({ body: msgBody, config: { url: "", key: "" } });
  assert.equal(r.text, "雾港来信:env-model");
  assert.ok(r.polls > 1, "deltas arrive incrementally");
  assert.equal(JSON.parse(seen.at(-1).body).stream, true);
});

test("AI job uses a key typed in the view and its model", async () => {
  const r = await runJob({ body: { ...msgBody, model: "ui-model" }, config: { url: base + "/v1/chat/completions", key: "sk-ui" } });
  assert.equal(r.text, "雾港来信:ui-model");
  assert.equal(seen.at(-1).headers.authorization, "Bearer sk-ui");
});

test("env key is never sent to a different endpoint", async () => {
  const r = await c.tool("qiye_ai_start", { body: msgBody, config: { url: "https://other.example/v1/chat/completions", key: "" } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /密钥/);
});

test("AI job retries 503 before the first byte", async () => {
  sseMode = "flaky"; sseHits = 0;
  const r = await runJob({ body: msgBody, config: {} });
  assert.equal(r.text, "雾港来信:env-model");
  assert.equal(sseHits, 2);
  sseMode = "ok";
});

test("AI provider errors come back with status and body", async () => {
  sseMode = "fail";
  const r = await runJob({ body: msgBody, config: {} });
  assert.equal(r.error.status, 402);
  assert.match(r.error.body, /no balance/);
  sseMode = "ok";
});

test("AI proxy mode targets the book server /api/ai with auth", async () => {
  const r = await runJob({ body: msgBody, config: { proxy: true } });
  assert.equal(r.error.status, 404); // the fake book server has no /api/ai
  const last = seen.at(-1);
  assert.equal(last.url, "/api/ai");
  assert.equal(last.headers["x-qiye"], "ai");
  assert.ok(last.headers.authorization.startsWith("Basic "));
});

test("AI cancel stops a job", async () => {
  const { job } = await c.ok("qiye_ai_start", { body: msgBody, config: {} });
  assert.equal((await c.ok("qiye_ai_cancel", { job })).cancelled, true);
  const r = await c.ok("qiye_ai_poll", { job, since: 0 });
  assert.equal(r.done, true);
});

test("kv set/get persists patches across restarts", async () => {
  await c.ok("qiye_kv_set", { local: { set: { a: "1", "qiye-style": "{\"color\":\"夜间\"}" } }, session: { set: { d: "draft" } } });
  await c.ok("qiye_kv_set", { local: { remove: ["a"] } });
  const cli = client();
  try {
    await cli.init();
    const v = await cli.ok("qiye_kv_get");
    assert.deepEqual(v, { local: { "qiye-style": "{\"color\":\"夜间\"}" }, session: { d: "draft" } });
  } finally { cli.close(); }
  const onDisk = JSON.parse(await readFile(path.join(data, "storage.json"), "utf8"));
  assert.equal(onDisk.session.d, "draft");
});

test("large kv results are parked and fetched in chunks", async () => {
  await c.ok("qiye_kv_set", await upload(c, { session: { set: { huge: big } } }));
  const r = await c.ok("qiye_kv_get");
  assert.equal(r.chunked, true);
  const v = JSON.parse((await unpark(c, r)).toString("utf8"));
  assert.equal(v.session.huge, big);
  await c.ok("qiye_kv_set", { session: { remove: ["huge"] } });
});

test("save_file sanitizes names and never overwrites", async () => {
  const a = await c.ok("qiye_save_file", { name: "../../雾港:来信?.txt", text: "正文" });
  const dir = path.join(home, "Downloads", "Qiye");
  assert.equal(path.dirname(a.path), dir);
  assert.equal(path.basename(a.path), "_.._雾港_来信_.txt");
  const b = await c.ok("qiye_save_file", { name: "../../雾港:来信?.txt", base64: Buffer.from("二").toString("base64") });
  assert.equal(path.basename(b.path), "_.._雾港_来信_ (1).txt");
  assert.equal(await readFile(a.path, "utf8"), "正文");
  assert.equal(await readFile(b.path, "utf8"), "二");
  const c2 = await c.ok("qiye_save_file", { name: "...", text: "x" });
  assert.equal(path.basename(c2.path), "qiye-export");
  const d = await c.ok("qiye_save_file", { name: "CON.txt", text: "x" });
  assert.equal(path.basename(d.path), "_CON.txt");
  assert.equal((await readdir(dir)).length, 4);
  assert.equal((await c.tool("qiye_save_file", { name: "x" })).isError, true);
});

test("unknown tools are reported as tool errors", async () => {
  const r = await c.tool("qiye_nope");
  assert.equal(r.isError, true);
});
