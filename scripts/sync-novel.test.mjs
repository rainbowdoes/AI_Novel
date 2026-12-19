import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { renderReadme, serializeManifest } from '../lib/publication.mjs';
import { syncNovel } from './sync-novel.mjs';

const id = 'T02', title = '北风';
const request = { url:'http://127.0.0.1:3000/mcp', id, title };
function source(chapters) {
  const files = new Map();
  const rows = chapters.map(([chapter, status, content]) => {
    const path = 'chapters/' + String(chapter).padStart(4, '0') + '.txt';
    const sha256 = createHash('sha256').update(content).digest('hex');
    files.set(chapter, { id, chapter, path, content, sha256 });
    return { chapter, title:'风' + chapter, status, path, sha256 };
  });
  const data = { format:'qiye-public/1', id, title, chapters:rows };
  const index = { id, title, manifest:serializeManifest(data), readme:renderReadme(data) };
  return n => n === undefined ? index : files.get(n);
}
const first = source([[1, 'official', '第一章\n\n晴。\n'], [2, 'pending', '第二章\n雨。\n']]);
const next = source([[1, 'official', '第一章\n\n晴。\n'], [2, 'official', '第二章\n定稿。\n'], [3,'pending','雪。']]);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'qiye-publication-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const book = join(root, 'novels', id);
  const path = s => join(book, s);
  const read = s => readFileSync(path(s), 'utf8');
  const calls = [];
  let get = first;
  const fetchImpl = async (url, options) => {
    assert.equal(url.href, request.url);
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.redirect, 'error');
    const rpc = JSON.parse(options.body);
    assert.equal(rpc.method, 'tools/call');
    assert.equal(rpc.params.name, 'qiye_publication');
    const chapter = rpc.params.arguments.chapter;
    assert.deepEqual(rpc.params.arguments, chapter ? {id,chapter} : {id});
    calls.push(chapter);
    const result = { content:[{ type:'text', text:JSON.stringify(get(chapter)) }] };
    return Response.json({jsonrpc:'2.0', id:rpc.id, result});
  };
  const run = (args = {}) => syncNovel({...request,...args}, {root,fetchImpl,authorization:'Bearer fixture'});
  return { root, book, path, read, calls, run, set(fn){ get=fn;calls.length=0; } };
}

test('仅检查不落盘，增量只读变动章节，状态变化、撤稿与非托管文件各自处理', async t=>{
  const x = fixture(t);
  const plan = await x.run();
  assert.equal(plan.length,4);
  assert(!existsSync(join(x.root, 'novels')));
  assert.deepEqual(await x.run({apply:true}),plan);
  assert.equal(x.read('README.md'), first().readme);
  assert.equal(x.read('index.json'), first().manifest);
  assert.equal(x.read('chapters/0001.txt'), first(1).content);
  writeFileSync(x.path('chapters/extra.txt'), '保留');
  x.set(first);
  assert.deepEqual(await x.run({apply:true}), []);
  assert.deepEqual(x.calls,[undefined,undefined]);
  x.set(next);
  await x.run({apply:true});
  assert.deepEqual(x.calls,[undefined,2,3,undefined]);
  assert.equal(x.read('chapters/0002.txt'),next(2).content);
  x.set(first);
  const pending = await x.run({apply:true});
  assert.deepEqual(pending.filter(x=>x.action==='remove'),[{path:'novels/T02/chapters/0003.txt',action:'remove'}]);
  assert(!existsSync(x.path('chapters/0003.txt')));
  assert.equal(x.read('chapters/extra.txt'), '保留');
});

test('保护作者手改文件，禁止覆盖未受管理的同名章节',async t=>{
  const x=fixture(t);
  await x.run({apply:true});
  x.set(next);
  for(const file of ['README.md','index.json','chapters/0002.txt']){
    const old=x.read(file);
    writeFileSync(x.path(file),'手改');
    await assert.rejects(x.run({apply:true}));
    assert.equal(x.read(file),'手改');
    writeFileSync(x.path(file),old);
  }
  writeFileSync(x.path('chapters/0003.txt'),'非托管');
  await assert.rejects(x.run({apply:true}),/手动/);
  assert.equal(x.read('chapters/0002.txt'),first(2).content);
  assert.equal(x.read('chapters/0003.txt'),'非托管');
  x.set(source([[1,'official','另一章']]));
  writeFileSync(x.path('chapters/0002.txt'),'撤销前已改');
  await assert.rejects(x.run({apply:true}),/手动/);
  assert.equal(x.read('chapters/0002.txt'),'撤销前已改');
});

test('校验书名、摘要与版本，前后状态变化不产生部分文件',async t=>{
  const x=fixture(t);
  await assert.rejects(x.run({title:'错误'}),/书名/);
  x.set(n=>n===2?{...first(2),content:'未校验正文'}:first(n));
  await assert.rejects(x.run({apply:true}),/摘要/);
  assert(!existsSync(x.book));
  let count=0;
  x.set(n=>!n&&++count===2?next():first(n));
  await assert.rejects(x.run({apply:true}),/作品发生变化/);
  assert(!existsSync(x.book));
  x.set(first);
  await x.run({apply:true});
  x.set(n=>{
    if(n===3)writeFileSync(x.path('chapters/0001.txt'),'并发修改');
    return next(n);
  });
  await assert.rejects(x.run({apply:true}),/本地文件发生变化/);
  assert.equal(x.read('chapters/0001.txt'),'并发修改');
  assert.equal(x.read('index.json'),first().manifest);
});

test('拒绝目录穿越、非公开清单字段和不安全的传输',async t=>{
  const x=fixture(t);
  for(const url of ['http://example.org/mcp','file:///tmp/mcp','https://u:p@example.org/mcp','https://example.org/mcp?token=bad']){
    await assert.rejects(x.run({url}),/HTTPS/);
  }
  await assert.rejects(x.run({id:'../../outside'}),/编号/);
  assert.equal(x.calls.length,0);
  for(const patch of [{path:'../outside.txt'},{status:'discarded'},{notes:[]}]){
    const json=JSON.parse(first().manifest);
    Object.assign(json.chapters[0],patch);
    x.set(()=>({...first(),manifest:JSON.stringify(json,null,2)+'\n'}));
    await assert.rejects(x.run({apply:true}),/章节格式/);
  }
  assert(!existsSync(x.book));
});

test('拒绝符号链接目录与目标文件', {skip:process.platform==='win32'},async t=>{
  const x=fixture(t);
  mkdirSync(join(x.root,'novels'));
  symlinkSync(x.root,x.book,'dir');
  await assert.rejects(x.run({apply:true}),/符号链接/);
  rmSync(x.book);
  await x.run({apply:true});
  const chapter=x.path('chapters/0002.txt');
  rmSync(chapter);
  symlinkSync(x.path('README.md'),chapter);
  x.set(next);
  await assert.rejects(x.run({apply:true}),/不安全/);
  assert.equal(x.read('README.md'),first().readme);
});
