/// <reference types="vite/client" />

declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    QIYE_PASSWORD?: string;
    QIYE_AI_URL?: string;
    QIYE_AI_KEY?: string;
    QIYE_AI_MODEL?: string;
  }
}
