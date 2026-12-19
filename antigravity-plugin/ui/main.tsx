// Entry for the 栖页 MCP App view. Shims are installed before the existing web
// page is imported/rendered, so app/ code runs unchanged inside the sandbox.
import { createRoot, type Root } from "react-dom/client";
import { app, call, connect } from "./bridge";
import { installDownloads, installFetch, installStorage, notice } from "./shims";
import { installAI, type HostInfo } from "./ai";
import "../../app/globals.css";

const rootEl = document.getElementById("root")!;
let root: Root | null = null;
let generation = 0;
let currentBook = "";

function showFatal(text: string) {
  rootEl.innerHTML = "";
  const p = document.createElement("div");
  p.style.cssText = "padding:32px;font:14px/1.7 system-ui,sans-serif;color:#334";
  p.textContent = text;
  rootEl.appendChild(p);
}

function focusBook(book: string, local: Storage) {
  currentBook = book;
  // The page picks `?book=` first and falls back to the last active book.
  try { local.setItem("qiye-active", book); } catch { /* ignore */ }
  try { history.replaceState(null, "", "?book=" + encodeURIComponent(book)); } catch { /* opaque origin */ }
}

async function main() {
  // Tool input (e.g. {book}) arrives as a notification right after initialize,
  // so the handler must be registered before connecting.
  let firstInput: ((v: unknown) => void) | null = null;
  const gotInput = new Promise<unknown>(ok => { firstInput = ok; });
  let local: Storage | null = null;
  app.ontoolinput = params => {
    const args = (params?.arguments ?? {}) as { book?: unknown };
    if (firstInput) { firstInput(args); firstInput = null; return; }
    // A repeat agent call updates the open tab in place: remount on a new book.
    const book = typeof args.book === "string" ? args.book.trim() : "";
    if (book && book !== currentBook && local) { focusBook(book, local); void render(); }
  };

  try {
    await connect();
  } catch (e) {
    showFatal("栖页书房需要在 Antigravity App 中打开（" + ((e as Error)?.message || e) + "）。");
    return;
  }

  installFetch();
  installDownloads();
  const [stores, host] = await Promise.all([
    installStorage(),
    call<HostInfo>("qiye_host_info").catch(e => { notice("未能读取插件配置：" + (e?.message || e), true); return null; })
  ]);
  local = stores.local;
  installAI(host);

  // Follow the host theme on first use; the reader's own choice wins afterwards.
  if (app.getHostContext()?.theme === "dark" && !stores.local.getItem("qiye-style")) stores.local.seed("qiye-style", JSON.stringify({ color: "夜间" }));

  const args = await Promise.race([gotInput, new Promise(ok => setTimeout(() => ok(null), 300))]) as { book?: unknown } | null;
  firstInput = null;
  if (args && typeof args.book === "string" && args.book.trim()) focusBook(args.book.trim(), stores.local);

  await render();
}

async function render() {
  const { default: Home } = await import("../../app/page");
  const key = ++generation;
  if (!root) root = createRoot(rootEl);
  root.render(<Home key={key} />);
}

main().catch(e => showFatal("栖页书房启动失败：" + ((e as Error)?.message || e)));
