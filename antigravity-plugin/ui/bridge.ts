// Host bridge: tools/call with a concurrency limit and transparent chunking in
// both directions, so payloads larger than the host's 1 MiB tool-result cap
// (multi-MB books and backups) still round-trip.
import { App, PostMessageTransport } from "@modelcontextprotocol/ext-apps";

/** Raw bytes per uploaded part (base64 ≈ 512 KiB). Mirrors CHUNK_BYTES on the server. */
const PART_BYTES = 384 * 1024;
/** Arguments larger than this (UTF-8 JSON bytes) are uploaded in parts first. */
const UPLOAD_LIMIT = 600 * 1024;
/** The host allows 4 concurrent tools/call per view; queue beyond 3 to leave headroom. */
const MAX_CONCURRENT = 3;
const TIMEOUT = 5 * 60 * 1000;

export const app = new App({ name: "qiye", version: "1.0.0" }, {}, { autoResize: false });

type Parked = { chunked: true; id: string; total: number; bytes?: number };
export const isParked = (v: unknown): v is Parked => !!v && typeof v === "object" && (v as Parked).chunked === true && typeof (v as Parked).id === "string";

let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>(ok => waiting.push(ok));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

const utf8 = new TextEncoder(), fromUtf8 = new TextDecoder();
export function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64: string) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function abortError() { return new DOMException("The operation was aborted.", "AbortError"); }

async function raw(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  if (signal?.aborted) throw abortError();
  return slot(async () => {
    if (signal?.aborted) throw abortError();
    const r = await app.callServerTool({ name, arguments: args }, { signal, timeout: TIMEOUT });
    const text = (r.content ?? []).map(c => (c.type === "text" ? c.text : "")).join("");
    if (r.isError) throw new Error(text || "插件工具调用失败：" + name);
    if (r.structuredContent !== undefined) return r.structuredContent;
    try { return JSON.parse(text); } catch { return text; }
  });
}

/** Download every part of a parked payload and return its bytes. */
export async function fetchParked(p: Parked, signal?: AbortSignal): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let i = 0; i < p.total; i++) {
    const r = await raw("qiye_chunk", { id: p.id, index: i }, signal) as { data: string };
    const bytes = fromBase64(r.data);
    parts.push(bytes); size += bytes.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}

/** Call an app-only server tool. Large arguments and results are chunked transparently. */
export async function call<T = unknown>(name: string, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  let sent = args;
  const bytes = utf8.encode(JSON.stringify(args));
  if (bytes.length > UPLOAD_LIMIT) {
    let id: string | undefined;
    for (let i = 0; i < bytes.length; i += PART_BYTES) {
      const r = await raw("qiye_upload", { ...(id ? { id } : {}), data: toBase64(bytes.subarray(i, i + PART_BYTES)) }, signal) as { id: string };
      id = r.id;
    }
    sent = { __upload: id };
  }
  const out = await raw(name, sent, signal);
  if (isParked(out)) return JSON.parse(fromUtf8.decode(await fetchParked(out, signal))) as T;
  return out as T;
}

export async function connect(timeoutMs = 8000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      app.connect(new PostMessageTransport(window.parent, window.parent)),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error("未连接到 Antigravity 宿主")), timeoutMs); })
    ]);
  } finally { clearTimeout(timer); }
}
