// One-way, local checkout only. No Git credentials, commits, or pushes.
import { createHash } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderReadme, serializeManifest } from '../lib/publication.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
function ensure(ok, message) {
  if (!ok) throw new Error(message);
}
function parseJson(source) {
  try { return JSON.parse(source); }
  catch { throw new Error('收到无效的 JSON，请检查端点和本地目录。'); }
}
function shape(obj, keys) {
  return obj && typeof obj === 'object' && Object.keys(obj).length === keys.length &&
    keys.every(k => Object.hasOwn(obj, k));
}
function manifestOf(raw, id) {
  const m = parseJson(raw);
  ensure(shape(m, ['format', 'id', 'title', 'chapters']) && m.format === 'qiye-public/1' &&
    m.id === id && typeof m.title === 'string' && m.title.trim() && Array.isArray(m.chapters),
    '清单不是指定作品的公开正文目录。');
  let prev = 0;
  for (const c of m.chapters) {
    ensure(shape(c, ['chapter', 'title', 'status', 'path', 'sha256']) &&
      Number.isSafeInteger(c.chapter) && c.chapter > prev && typeof c.title === 'string' &&
      ['official', 'pending'].includes(c.status) &&
      c.path === 'chapters/' + String(c.chapter).padStart(4, '0') + '.txt' &&
      typeof c.sha256 === 'string' && /^[a-f0-9]{64}$/.test(c.sha256), '公开清单章节格式不正确。');
    prev = c.chapter;
  }
  ensure(serializeManifest(m) === raw, '清单不是标准格式，请核对手动修改。');
  return m;
}

function publicationReader(url, id, fetchImpl, authorization) {
  let endpoint;
  try { endpoint = new URL(url); } catch { throw new Error('需要完整的 MCP 端点。'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  ensure((endpoint.protocol === 'https:' || (endpoint.protocol === 'http:' && loopback)) &&
    !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash &&
    /\/mcp\/?$/.test(endpoint.pathname), '请使用 HTTPS 或本机回环的 /mcp 地址，不要在 URL 中传递凭据。');
  let rpcId = 0;
  return async function read(chapter) {
    const seq = ++rpcId;
    const headers = { 'Content-Type':'application/json', Accept:'application/json' };
    if (authorization) headers.Authorization = authorization;
    const response = await fetchImpl(endpoint, {
      method:'POST', headers, redirect:'error', credentials:'omit', cache:'no-store',
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ jsonrpc:'2.0', id:seq, method:'tools/call',
        params:{ name:'qiye_publication', arguments:{ id, chapter } } })
    }).catch(() => { throw new Error('请求失败，请检查连接、证书及重定向设置。'); });
    ensure(response.ok && !response.redirected, 'MCP 请求失败，HTTP ' + response.status);
    const data = parseJson(await response.text());
    const part = data?.result?.content?.[0];
    ensure(data?.jsonrpc === '2.0' && data.id === seq && !data.error && !data.result?.isError &&
      part?.type === 'text' && typeof part.text === 'string', '公开正文工具未返回有效结果，请检查作品编号与权限。');
    const row = parseJson(part.text);
    ensure(row?.id === id, '作品编号不匹配。');
    return row;
  };
}

// All network reads finish before filesystem changes. Check every managed file
// a second time just before applying, including the locally unchanged files.
function checkout(root, id) {
  const parent = join(realpathSync(root), 'novels');
  const folder = join(parent, id);
  const dirs = [parent, folder, join(folder, 'chapters')];
  const observations = new Map();
  const changes = [];
  function inspect(create = false) {
    for (const dir of dirs) {
      const info = stat(dir);
      ensure(!info || info.isDirectory(), '目标目录不可使用符号链接或普通文件。');
      if (create && !info) mkdirSync(dir);
    }
  }
  function read(path) {
    const target = join(folder, path);
    const info = stat(target);
    ensure(!info || info.isFile(), '不安全的目标文件 ' + path);
    return info ? readFileSync(target) : null;
  }
  function observe(path) {
    const bytes = read(path);
    observations.set(path, bytes && digest(bytes));
    return bytes;
  }
  function plan(path, text) {
    const before = observations.get(path);
    const after = text === null ? null : digest(text);
    if (before !== after) changes.push({ path, text, before, after });
  }
  function verify() {
    inspect();
    for (const [path, hash] of observations) {
      const bytes = read(path);
      ensure((bytes && digest(bytes)) === hash, '同步过程中本地文件发生变化，请重新检查。');
    }
  }
  function commit() {
    if (!changes.length) return;
    inspect(true);
    const stage = mkdtempSync(join(folder, '.qiye-sync-'));
    const undo = [];
    try {
      for (const [i, op] of changes.entries()) {
        if (op.text !== null) writeFileSync(join(stage, 'new-' + i), op.text, { flag:'wx' });
      }
      verify();
      for (const [i, op] of changes.entries()) {
        const file = join(folder, op.path);
        const old = join(stage, 'old-' + i);
        if (op.before !== null) {
          renameSync(file, old);
          undo.push(() => linkSync(old, file));
          ensure(stat(old)?.isFile() && digest(readFileSync(old)) === op.before, '本地文件已变化。');
        }
        if (op.after !== null) {
          // A hard link fails if an untracked file appeared since verification.
          linkSync(join(stage, 'new-' + i), file);
          undo.push(() => {
            ensure(digest(read(op.path)) === op.after, '无法安全撤销。');
            unlinkSync(file);
          });
        }
      }
    } catch (error) {
      let conflict = false;
      for (const rollback of undo.reverse()) {
        try { rollback(); } catch { conflict = true; }
      }
      if (conflict) throw new Error('发现并发修改，已保留恢复文件于 ' + stage);
      rmSync(stage, { recursive:true, force:true });
      throw error;
    }
    rmSync(stage, { recursive:true, force:true });
  }
  inspect();
  return { observe, plan, verify, commit, changes };
}

export async function syncNovel({ url, id, title, apply = false },
  { root = rootDir, fetchImpl = fetch, authorization = process.env.QIYE_AUTHORIZATION } = {}) {
  ensure(typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id), '作品编号不合法。');
  const remote = publicationReader(url, id, fetchImpl, authorization);
  const disk = checkout(root, id);
  const oldIndex = disk.observe('index.json');
  const oldReadme = disk.observe('README.md');
  const previous = oldIndex && manifestOf(oldIndex.toString('utf8'), id);
  ensure(previous ? oldReadme?.equals(Buffer.from(renderReadme(previous))) : oldReadme === null,
    '本地 README.md 未受管理或已有改动，请先核对。');
  const current = await remote();
  const manifest = manifestOf(current.manifest, id);
  ensure(manifest.title === current.title && (title === undefined || title === manifest.title) &&
    current.readme === renderReadme(manifest), '书名或目录内容与公开清单不一致。');
  const old = new Map((previous?.chapters ?? []).map(c => [c.path, c]));
  const next = new Map(manifest.chapters.map(c => [c.path, c]));
  for (const path of new Set([...old.keys(), ...next.keys()])) {
    const local = disk.observe(path);
    const before = old.get(path);
    const after = next.get(path);
    ensure(before ? local && digest(local) === before.sha256 : local === null,
      '已有未管理的文件、本地手动改动或缺失的章节，已中止 ' + path);
    if (!after) disk.plan(path, null);
    else if (before?.sha256 !== after.sha256) {
      const r = await remote(after.chapter);
      ensure(r.chapter === after.chapter && r.path === path && typeof r.content === 'string' &&
        r.sha256 === after.sha256 && digest(r.content) === after.sha256, '章节摘要不一致 ' + path);
      disk.plan(path, r.content);
    }
  }
  disk.plan('README.md', current.readme);
  disk.plan('index.json', current.manifest);
  const latest = await remote();
  ensure(latest.manifest === current.manifest && latest.readme === current.readme &&
    latest.title === current.title, '同步过程中作品发生变化，请重新检查。');
  disk.verify();
  if (apply) disk.commit();
  return disk.changes.map(({ path, before, after }) => ({
    path: 'novels/' + id + '/' + path,
    action: before === null ? 'add' : after === null ? 'remove' : 'update'
  }));
}

async function main() {
  const { values } = parseArgs({ options:{
    url:{ type:'string' }, id:{ type:'string' }, title:{ type:'string' },
    check:{ type:'boolean' }, apply:{ type:'boolean' }, help:{ type:'boolean' }
  } });
  if (values.help) {
    console.log('node scripts/sync-novel.mjs --url http://127.0.0.1:3000/mcp --id B001 [--title 书名] [--check | --apply]');
    return;
  }
  ensure(!(values.check && values.apply), '请只选择 --check 或 --apply。');
  const changes = await syncNovel(values);
  for (const item of changes) console.log(item.action, item.path);
  console.log(!changes.length ? '正文已同步。' : values.apply ? '本地镜像已更新。' : '仅检查，未写入文件。');
  if (!values.apply && changes.length) process.exitCode = 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // Parse errors and raw network errors can contain arguments, secrets or prose.
    console.error(error?.code ? '同步失败，错误代码 ' + error.code : error.message);
    process.exitCode = 1;
  });
}
