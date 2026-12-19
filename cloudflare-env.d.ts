/// <reference types="vite/client" />

declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    QIYE_PASSWORD?: string;
  }
}
