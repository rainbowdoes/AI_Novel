// Builds the 栖页 web page into one self-contained HTML file for the Antigravity
// MCP App (`ui://qiye/app.html`). The iframe is default-deny CSP with no network,
// so every asset (JS, CSS, images) must be inlined.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const pub = path.join(repo, "public");
const mime: Record<string, string> = { ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };
const dataUri = (file: string) => "data:" + (mime[path.extname(file)] ?? "application/octet-stream") + ";base64," + readFileSync(path.join(pub, file)).toString("base64");

/** Rewrite root-relative public assets (`url(/bay.webp)`, `src="/favicon.svg"`) in app code to data URIs. */
function inlinePublic(): Plugin {
  const appDir = path.join(repo, "app") + path.sep;
  return {
    name: "qiye-inline-public",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0];
      if (!file.startsWith(appDir)) return null;
      let out = code;
      if (file.endsWith(".css")) out = out.replace(/url\(\s*(['"]?)\/([\w.-]+\.(?:webp|svg|png|jpg))\1\s*\)/g, (_, _q, name: string) => "url(\"" + dataUri(name) + "\")");
      if (/\.[jt]sx?$/.test(file)) out = out.replace(/(["'])\/(favicon\.svg|bay\.webp|light\.webp)\1/g, (_, _q, name: string) => JSON.stringify(dataUri(name)));
      return out === code ? null : { code: out, map: null };
    }
  };
}

export default defineConfig({
  root: path.join(here, "ui"),
  base: "./",
  publicDir: false,
  plugins: [inlinePublic(), react(), viteSingleFile({ removeViteModuleLoader: true })],
  resolve: {
    alias: {
      // Server-only modules must never reach the view; fail loudly if they do.
      "cloudflare:workers": path.join(here, "ui", "server-only.ts")
    }
  },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: path.join(here, "qiye", "ui"),
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 4096,
    rollupOptions: { input: path.join(here, "ui", "app.html") }
  }
});
