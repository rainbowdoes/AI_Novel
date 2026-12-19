// Dev-only: drive headless Chrome over CDP against the harness, print console
// output + the host log, optionally run JS inside the view frame, save a screenshot.
//   node antigravity-plugin/dev/cdp-check.mjs http://127.0.0.1:4100/ /tmp/shot.png [script-for-view]
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const [url = "http://127.0.0.1:4100/", shot = "/tmp/qiye.png", viewScript = ""] = process.argv.slice(2);
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=9333", "--disable-site-isolation-trials", "--disable-features=IsolateOrigins,site-per-process", "--window-size=1400,900", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch("http://127.0.0.1:9333/json")).json(); if (targets.length) break; } catch {}
  await sleep(200);
}
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const contexts = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled") console.log("[console." + m.params.type + "]", m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  if (m.method === "Runtime.exceptionThrown") console.log("[exception]", m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Log.entryAdded") console.log("[log." + m.params.entry.level + "]", m.params.entry.text, m.params.entry.url ?? "");
  if (m.method === "Runtime.executionContextCreated") contexts.push(m.params.context);
  if (m.method === "Runtime.executionContextDestroyed") { const i = contexts.findIndex((c) => c.id === m.params.executionContextId); if (i >= 0) contexts.splice(i, 1); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
await send("Page.navigate", { url });
await sleep(6000);
if (viewScript) {
  const frameCtx = contexts.filter((c) => c.auxData?.isDefault && c.auxData.frameId !== page.id).at(-1);
  const r = await send("Runtime.evaluate", { expression: viewScript, contextId: frameCtx?.id, awaitPromise: true, returnByValue: true });
  console.log("[view-eval ctx]", JSON.stringify(contexts.map((c) => [c.id, c.origin, c.auxData])));
  console.log("[view-eval]", JSON.stringify(r.result?.result?.value ?? r.result ?? r));
  await sleep(3000);
}
const log = await send("Runtime.evaluate", { expression: "document.getElementById('log')?.textContent", returnByValue: true });
console.log("---- host log ----\n" + log.result?.result?.value);
const png = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(shot, Buffer.from(png.result.data, "base64"));
console.log("screenshot", shot);
ws.close(); chrome.kill();
process.exit(0);
