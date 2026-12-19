// Client-side model access. The web page streams Chat Completions directly (or
// through the optional Worker proxy); the Antigravity plugin swaps in its own
// transport so requests leave from the local MCP server instead of the iframe.

export type AITask = "write" | "extract" | "audit" | "plan" | "revise";
export type AITier = "8k" | "32k" | "128k";
export type AIConfig = {
  url: string;
  model: string;
  key: string;
  /** Optional per-task model IDs; empty falls back to `model`. */
  models?: Partial<Record<AITask, string>>;
  /** Send through the book server's /api/ai proxy (key held as a Worker secret). */
  proxy?: boolean;
  /** Context window class used to scale the writing-material budget. */
  tier?: AITier;
  /** Generation flow: two-step writes prose first and extracts memory separately. */
  flow?: "two-step" | "single";
};
export type AIRequest = {
  task: AITask;
  system?: string;
  user: string;
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
};
export type AITransport = (cfg: AIConfig, req: AIRequest, onDelta: (full: string) => void, signal: AbortSignal) => Promise<string>;
/** What the host (plugin) provides so the page can skip asking for a key. */
export type HostAI = { url?: string; model?: string; hasKey: boolean; label?: string };

export const defaultAI: AIConfig = { url: "https://api.deepseek.com/v1/chat/completions", model: "", key: "", models: {}, proxy: false, tier: "32k", flow: "two-step" };
export const tierScale: Record<AITier, number> = { "8k": 0.4, "32k": 1, "128k": 2.2 };

let transport: AITransport = browserTransport;
let host: HostAI | null = null;
export function setAITransport(t: AITransport) { transport = t; }
export function setHostAI(h: HostAI | null) { host = h; }
export function hostAI() { return host; }

export function modelFor(cfg: AIConfig, task: AITask) {
  return (cfg.models?.[task] || cfg.model || host?.model || "").trim();
}
/** Whether a request can be sent without asking the author for anything else. */
export function aiReady(cfg: AIConfig) {
  if (cfg.proxy) return true;
  if (!modelFor(cfg, "write")) return false;
  return !!cfg.key || !!host?.hasKey;
}

export function requestBody(cfg: AIConfig, req: AIRequest, stream: boolean) {
  const messages = [
    ...(req.system ? [{ role: "system", content: req.system }] : []),
    { role: "user", content: req.user }
  ];
  return {
    model: modelFor(cfg, req.task),
    messages,
    stream,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
    ...(req.json ? { response_format: { type: "json_object" } } : {})
  };
}

/** Turn a provider error body into something the author can act on. */
export function providerError(status: number, body: string) {
  let detail = "";
  try {
    const v = JSON.parse(body);
    detail = v?.error?.message || v?.message || v?.error || "";
    if (typeof detail !== "string") detail = JSON.stringify(detail);
  } catch { detail = body.slice(0, 200); }
  const hint = status === 401 || status === 403 ? "请检查密钥" : status === 402 ? "账户余额不足" : status === 404 ? "请检查接口地址和模型名" :
    status === 413 || /context|token/i.test(detail) ? "材料超出模型上下文，可在 AI 设置中调低上下文档位" : status === 429 ? "请求过于频繁或额度用尽" : "请检查模型和密钥";
  return new Error("生成失败（" + status + "）" + hint + (detail ? "：" + detail.slice(0, 240) : ""));
}

const retriable = (s: number) => s === 429 || s === 500 || s === 502 || s === 503 || s === 504;
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, fail) => {
  const t = setTimeout(ok, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); fail(new DOMException("aborted", "AbortError")); }, { once: true });
});

/** Parse an SSE (or plain JSON) Chat Completions response, reporting the accumulated text. */
export async function readCompletion(res: Response, onDelta: (full: string) => void) {
  const type = res.headers.get("content-type") || "";
  if (!type.includes("event-stream") || !res.body) {
    const v = await res.json() as { choices?: { message?: { content?: string } }[] };
    const text = v.choices?.[0]?.message?.content ?? "";
    onDelta(text);
    return text;
  }
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buf = "", text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return text;
      try {
        const v = JSON.parse(data) as { choices?: { delta?: { content?: string } }[]; error?: { message?: string } };
        if (v.error) throw new Error("生成中断：" + (v.error.message || "服务商返回错误"));
        const piece = v.choices?.[0]?.delta?.content;
        if (piece) { text += piece; onDelta(text); }
      } catch (e) { if (e instanceof Error && e.message.startsWith("生成中断")) throw e; }
    }
  }
  return text;
}

async function browserTransport(cfg: AIConfig, req: AIRequest, onDelta: (full: string) => void, signal: AbortSignal) {
  const url = cfg.proxy ? "/api/ai" : cfg.url.trim();
  if (!cfg.proxy && !/^https:\/\/[^/]+\/.+/.test(url)) throw new Error("请填写完整的 HTTPS 接口地址");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.proxy) headers["X-Qiye"] = "ai"; else headers.Authorization = "Bearer " + cfg.key;
  const body = JSON.stringify(requestBody(cfg, req, true));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: "POST", headers, body, signal, ...(cfg.proxy ? {} : { credentials: "omit" as const, redirect: "error" as const }) });
    if (res.ok) return readCompletion(res, onDelta);
    const text = await res.text().catch(() => "");
    if (attempt < 2 && retriable(res.status)) {
      const after = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 20) * 1000 : 1000 * 3 ** attempt, signal);
      continue;
    }
    throw providerError(res.status, text);
  }
}

/**
 * Run one request. `onDelta` receives the full text so far. When aborted the
 * partial text is returned with `stopped: true`, so the author keeps it.
 */
export async function runAI(cfg: AIConfig, req: AIRequest, onDelta: (full: string) => void, signal: AbortSignal): Promise<{ text: string; stopped: boolean }> {
  let latest = "";
  const track = (s: string) => { latest = s; onDelta(s); };
  try {
    const text = await transport(cfg, req, track, signal);
    if (!text.trim()) throw new Error("模型未返回正文，请检查接口格式");
    return { text, stopped: false };
  } catch (e) {
    if (signal.aborted) return { text: latest, stopped: true };
    if (e instanceof TypeError) throw new Error(cfg.proxy ? "连接书房代理失败，请检查网络" : "连接失败。请检查接口是否允许浏览器跨域访问，或在 AI 设置中改用书房代理。");
    throw e;
  }
}
