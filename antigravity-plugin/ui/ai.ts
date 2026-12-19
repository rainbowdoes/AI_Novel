// AI transport for plugin mode: the local MCP server performs the Chat
// Completions request (no CORS, env key never reaches the iframe) and the view
// polls the accumulated text.
import { providerError, requestBody, setAITransport, setHostAI, type AITransport } from "../../lib/ai";
import { call } from "./bridge";

type Poll = { delta: string; length: number; done: boolean; error?: { status?: number; body?: string; message?: string } };
export type HostInfo = { qiyeUrl: string; version: string; hasPassword: boolean; ai: { url: string; model: string; hasKey: boolean } };

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  const t = setTimeout(ok, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); no(new DOMException("aborted", "AbortError")); }, { once: true });
});

export function installAI(host: HostInfo | null) {
  if (host) setHostAI({ url: host.ai.url, model: host.ai.model, hasKey: host.ai.hasKey, label: "Antigravity 插件" });
  const transport: AITransport = async (cfg, req, onDelta, signal) => {
    const key = (cfg.key || "").trim();
    // Without a typed key the plugin's own endpoint + key are used, so the page
    // URL only matters when the author supplies a key for it.
    const config = cfg.proxy ? { proxy: true } : { url: key ? cfg.url.trim() : "", key };
    const { job } = await call<{ job: string }>("qiye_ai_start", { body: requestBody(cfg, req, true), config }, signal);
    const cancel = () => { void call("qiye_ai_cancel", { job }).catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    let text = "";
    try {
      for (;;) {
        if (signal.aborted) throw new DOMException("aborted", "AbortError");
        const r = await call<Poll>("qiye_ai_poll", { job, since: text.length });
        if (r.delta) { text += r.delta; onDelta(text); }
        if (r.error) throw r.error.status ? providerError(r.error.status, r.error.body || "") : new Error(r.error.message || "生成失败");
        if (r.done && r.length <= text.length) return text;
        if (!r.done || r.length <= text.length) await sleep(300, signal);
      }
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
  setAITransport(transport);
}
