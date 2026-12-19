// Post-build checks for the 栖页 Antigravity plugin (run by `npm run plugin:build`).
import { readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = path.join(here, "qiye");
const problems = [];
const html = path.join(plugin, "ui", "app.html");

const size = statSync(html).size;
if (size > 10 * 1024 * 1024) problems.push("ui/app.html is " + size + " bytes (> 10 MiB host cap)");
const text = readFileSync(html, "utf8");
const external = [...text.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)=["']((?!data:)[^"']+)["']/gi)].map((m) => m[1]);
if (external.length) problems.push("ui/app.html references external assets: " + external.slice(0, 5).join(", "));
if (/url\(\s*["']?\/(?!\/)/.test(text)) problems.push("ui/app.html still has root-relative url(/...) references");

const manifest = JSON.parse(readFileSync(path.join(plugin, "plugin.json"), "utf8"));
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.name)) problems.push("plugin.json name is not kebab-case");
statSync(path.join(plugin, manifest.logo));
const mcp = JSON.parse(readFileSync(path.join(plugin, "mcp_config.json"), "utf8"));
for (const [key, s] of Object.entries(mcp.mcpServers)) {
  if (s.env && ("PLUGIN_ROOT" in s.env || "PLUGIN_DATA" in s.env)) problems.push(key + ": do not redeclare PLUGIN_ROOT/PLUGIN_DATA in env");
  for (const a of s.args ?? []) {
    const m = /^\$\{PLUGIN_ROOT\}\/(.+)$/.exec(a);
    if (m) statSync(path.join(plugin, m[1]));
  }
}
execFileSync(process.execPath, ["--check", path.join(plugin, "server", "index.mjs")]);

if (problems.length) {
  console.error("plugin check failed:\n- " + problems.join("\n- "));
  process.exit(1);
}
console.log("plugin ok: ui/app.html " + (size / 1024).toFixed(0) + " KiB, server syntax ok");
