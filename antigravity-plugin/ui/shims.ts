// Browser shims installed before the 栖页 page renders inside the sandboxed
// MCP App iframe: fetch → qiye_http, Web Storage → in-memory + persisted via
// qiye_kv_*, and blob downloads → qiye_save_file.
import { call, fetchParked, fromBase64, isParked, toBase64 } from "./bridge";

// ------------------------------------------------------------------ notices

const box = () => {
  let el = document.getElementById("qiye-plugin-notices");
  if (!el) {
    el = document.createElement("div");
    el.id = "qiye-plugin-notices";
    el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:2147483646;display:flex;flex-direction:column;gap:6px;max-width:min(420px,calc(100vw - 24px));pointer-events:none;font:13px/1.5 system-ui,sans-serif";
    document.body.appendChild(el);
  }
  return el;
};
export function notice(text: string, error = false, ms = 6000) {
  const n = document.createElement("div");
  n.textContent = text;
  n.style.cssText = "pointer-events:auto;padding:8px 12px;border-radius:8px;box-shadow:0 4px 16px #0003;word-break:break-all;color:#fff;background:" + (error ? "#b3261e" : "#2f3a68");
  box().appendChild(n);
  setTimeout(() => n.remove(), ms);
}

// ------------------------------------------------------------------ password prompt

let asking: Promise<boolean> | null = null;
let quietUntil = 0;
/** Ask once for the book server password; resolves true when a new one was saved. */
function askPassword(): Promise<boolean> {
  if (asking) return asking;
  if (Date.now() < quietUntil) return Promise.resolve(false);
  asking = new Promise<boolean>(done => {
    const veil = document.createElement("div");
    veil.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#0007;display:grid;place-items:center;font:14px/1.6 system-ui,sans-serif";
    const form = document.createElement("form");
    form.style.cssText = "background:#fff;color:#222;padding:20px;border-radius:12px;width:min(340px,calc(100vw - 32px));display:grid;gap:10px;box-shadow:0 10px 40px #0005";
    const title = document.createElement("b"); title.textContent = "书房需要作者密码";
    const hint = document.createElement("small"); hint.textContent = "密码保存在本机插件数据目录，仅用于访问书房。";
    const input = document.createElement("input"); input.type = "password"; input.autocomplete = "off"; input.placeholder = "QIYE_PASSWORD";
    input.style.cssText = "padding:8px;border:1px solid #bbb;border-radius:6px;font:inherit";
    const row = document.createElement("div"); row.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
    const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "取消";
    const ok = document.createElement("button"); ok.type = "submit"; ok.textContent = "连接";
    for (const b of [cancel, ok]) b.style.cssText = "padding:6px 14px;border-radius:6px;border:1px solid #889af1;background:" + (b === ok ? "#5164c4;color:#fff" : "#fff;color:#334");
    // appendChild only: workers-types in this repo shadows Element.append.
    for (const b of [cancel, ok]) row.appendChild(b);
    for (const el of [title, hint, input, row]) form.appendChild(el);
    veil.appendChild(form); document.body.appendChild(veil);
    setTimeout(() => input.focus(), 0);
    const finish = (v: boolean) => { veil.remove(); asking = null; done(v); };
    cancel.onclick = () => { quietUntil = Date.now() + 60000; finish(false); };
    form.onsubmit = e => {
      e.preventDefault();
      const password = input.value;
      if (!password) return;
      ok.disabled = true;
      call("qiye_set_password", { password }).then(() => finish(true), err => { notice(String(err?.message || err), true); finish(false); });
    };
  });
  return asking;
}

// ------------------------------------------------------------------ fetch

type HttpResult = { status: number; headers?: Record<string, string>; body?: string | { chunked: true; id: string; total: number }; bodyBase64?: string };

async function bodyOf(init: RequestInit | undefined, input: RequestInfo | URL): Promise<{ body?: string; bodyBase64?: string }> {
  let b: unknown = init?.body;
  if (b == null && input instanceof Request && input.body) b = await input.clone().arrayBuffer();
  if (b == null) return {};
  if (typeof b === "string") return { body: b };
  if (b instanceof URLSearchParams) return { body: b.toString() };
  if (b instanceof Blob) return { bodyBase64: toBase64(new Uint8Array(await b.arrayBuffer())) };
  if (b instanceof ArrayBuffer) return { bodyBase64: toBase64(new Uint8Array(b)) };
  if (ArrayBuffer.isView(b)) return { bodyBase64: toBase64(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)) };
  throw new TypeError("插件模式暂不支持这种请求体");
}

function urlOf(input: RequestInfo | URL) {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** Map anything that points at the page's own origin to a server path ("/api/..."). */
function serverPath(url: string): string | null {
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const u = new URL(url, location.href);
    if (location.origin !== "null" && u.origin === location.origin) return u.pathname + u.search;
  } catch { /* fall through */ }
  return null;
}

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

function withAbort<T>(p: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  return new Promise<T>((ok, no) => {
    const stop = () => no(new DOMException("The operation was aborted.", "AbortError"));
    signal.addEventListener("abort", stop, { once: true });
    p.then(v => { signal.removeEventListener("abort", stop); ok(v); }, e => { signal.removeEventListener("abort", stop); no(e); });
  });
}

export function installFetch() {
  const pluginFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = urlOf(input);
    const p = serverPath(url);
    if (p === null) throw new TypeError("插件模式下页面不能直接访问外部地址（" + url.slice(0, 80) + "），请求需经由插件转发。");
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach((v, k) => { headers[k] = v; });
    const payload = { method, path: p, headers, ...(await bodyOf(init, input)) };
    const run = async (): Promise<Response> => {
      const r = await call<HttpResult>("qiye_http", payload, signal ?? undefined);
      let bytes: Uint8Array | string | null;
      if (isParked(r.body)) bytes = await fetchParked(r.body, signal ?? undefined);
      else if (typeof r.bodyBase64 === "string") bytes = fromBase64(r.bodyBase64);
      else bytes = typeof r.body === "string" ? r.body : "";
      const status = r.status >= 200 && r.status <= 599 ? r.status : 502;
      const h = new Headers();
      for (const [k, v] of Object.entries(r.headers ?? {})) h.set(k, v);
      return new Response(NULL_BODY.has(status) || method === "HEAD" ? null : (bytes as BodyInit), { status, headers: h });
    };
    let res = await withAbort(run(), signal);
    if (res.status === 401 && await askPassword()) res = await withAbort(run(), signal);
    return res;
  };
  Object.defineProperty(window, "fetch", { value: pluginFetch, configurable: true, writable: true });
}

// ------------------------------------------------------------------ storage

type Scope = "local" | "session";
type Patch = { set: Record<string, string>; remove: Set<string>; clear: boolean };

class MemoryStorage implements Storage {
  #m = new Map<string, string>();
  constructor(private scope: Scope, private dirty: (scope: Scope, key: string | null, removed: boolean) => void) {}
  get length() { return this.#m.size; }
  key(i: number) { return [...this.#m.keys()][i] ?? null; }
  getItem(k: string) { return this.#m.has(String(k)) ? this.#m.get(String(k))! : null; }
  setItem(k: string, v: string) { k = String(k); v = String(v); if (this.#m.get(k) === v) return; this.#m.set(k, v); this.dirty(this.scope, k, false); }
  removeItem(k: string) { k = String(k); if (this.#m.delete(k)) this.dirty(this.scope, k, true); }
  clear() { this.#m.clear(); this.dirty(this.scope, null, true); }
  /** Load without scheduling a write-back. */
  seed(k: string, v: string) { this.#m.set(k, v); }
  [name: string]: unknown;
}

const pending: Record<Scope, Patch> = { local: fresh(), session: fresh() };
function fresh(): Patch { return { set: {}, remove: new Set(), clear: false }; }
let timer: ReturnType<typeof setTimeout> | null = null;
let stores: Record<Scope, MemoryStorage> | null = null;

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  const body: Record<string, unknown> = {};
  for (const scope of ["local", "session"] as const) {
    const p = pending[scope];
    if (!p.clear && !p.remove.size && !Object.keys(p.set).length) continue;
    body[scope] = { clear: p.clear, set: p.set, remove: [...p.remove] };
    pending[scope] = fresh();
  }
  if (Object.keys(body).length) call("qiye_kv_set", body).catch(e => notice("本地暂存未能写入插件：" + (e?.message || e), true));
}

export async function installStorage(): Promise<Record<Scope, MemoryStorage>> {
  const dirty = (scope: Scope, key: string | null, removed: boolean) => {
    const p = pending[scope];
    if (key === null) { pending[scope] = { set: {}, remove: new Set(), clear: true }; }
    else if (removed) { delete p.set[key]; p.remove.add(key); }
    else { p.remove.delete(key); p.set[key] = stores![scope].getItem(key)!; }
    if (!timer) timer = setTimeout(flush, 400);
  };
  stores = { local: new MemoryStorage("local", dirty), session: new MemoryStorage("session", dirty) };
  try {
    const saved = await call<{ local?: Record<string, string>; session?: Record<string, string> }>("qiye_kv_get");
    for (const scope of ["local", "session"] as const) for (const [k, v] of Object.entries(saved?.[scope] ?? {})) stores[scope].seed(k, v);
  } catch (e) { notice("未能读取插件暂存：" + ((e as Error)?.message || e), true); }
  for (const [prop, s] of [["localStorage", stores.local], ["sessionStorage", stores.session]] as const) {
    try { Object.defineProperty(window, prop, { value: s, configurable: true }); }
    catch { try { Object.defineProperty(Window.prototype, prop, { get: () => s, configurable: true }); } catch { /* keep native */ } }
  }
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  return stores;
}

// ------------------------------------------------------------------ downloads

export function installDownloads() {
  const blobs = new Map<string, Blob>();
  const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    const href = create(obj);
    if (obj instanceof Blob) blobs.set(href, obj);
    return href;
  };
  URL.revokeObjectURL = (href: string) => { blobs.delete(href); revoke(href); };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const href = this.href, name = this.getAttribute("download");
    const blob = name !== null && href.startsWith("blob:") ? blobs.get(href) : undefined;
    if (!blob) return click.call(this);
    const filename = name || "qiye-export";
    void (async () => {
      try {
        const text = /^(text\/|application\/json)/.test(blob.type);
        const args = text ? { name: filename, text: await blob.text() } : { name: filename, base64: toBase64(new Uint8Array(await blob.arrayBuffer())) };
        const r = await call<{ path: string }>("qiye_save_file", args);
        notice("已保存到 " + r.path, false, 9000);
      } catch (e) { notice("导出失败：" + ((e as Error)?.message || e), true); }
    })();
  };
}
