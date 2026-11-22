/**
 * 设置页生成的配置，交给真实的 MCP 打包产物，权限是否真的按它说的生效（MCP-05）。
 *
 * 单测里「生成」和「解析」各自都对，拼起来仍可能不对（MCP-02 的写工具单测全绿，
 * 发布版里却永远只读，原因是入口把配置写死了）。所以这里把两头真的接上：
 *
 *   mcp-config.ts 生成环境变量与参数 → 原样交给 esbuild 打出来的真实脚本 → stdio 调工具 → 看磁盘。
 *
 * 构建参数与 `mcp-bundle.test.mjs` 相同（那边有一条守卫保证它与 build.mjs 一致）。
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildEnv } from '../apps/desktop/src/main/mcp-config';

const { build } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))(
  'esbuild',
);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

let workDir;
let bundle;

beforeAll(async () => {
  workDir = mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-cfg-'));
  bundle = path.join(workDir, 'zznote-mcp.cjs');
  await build({
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    external: ['electron', 'electron-log'],
    logLevel: 'error',
    entryPoints: [path.join(repoRoot, 'apps/desktop/src/mcp/main.ts')],
    absWorkingDir: repoRoot,
    outfile: bundle,
  });
}, 60_000);

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

function makeVault(name, files) {
  const vault = path.join(workDir, name);
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(vault, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return vault;
}

/** 用设置页会生成的环境变量起真实进程，依次发请求，返回按 id 的响应。 */
function session(vault, settings, pro, calls) {
  const env = { ...process.env, ...buildEnv(settings, pro) };
  // buildEnv 里的 ELECTRON_RUN_AS_NODE 对 `node` 无意义也无害；用 node 跑同一份脚本。
  const child = spawn(process.execPath, [bundle, '--vault', vault], { env });
  return new Promise((resolve, reject) => {
    const results = new Map();
    let buffer = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`超时。stderr：${stderr.slice(0, 500)}`));
    }, 25_000);
    child.stderr.on('data', (c) => (stderr += c));
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (message.id !== undefined) results.set(message.id, message);
        if (results.size >= calls.length + 1) {
          clearTimeout(timer);
          child.kill();
          resolve(results);
        }
      }
    });
    child.on('exit', () => {
      if (results.size < calls.length + 1)
        reject(new Error(`进程提前退出。stderr：${stderr.slice(0, 500)}`));
    });
    const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    calls.forEach((call, index) =>
      send({ jsonrpc: '2.0', id: index + 2, method: 'tools/call', params: call }),
    );
  });
}

const text = (message) => message.result.content.map((c) => c.text ?? '').join('');

describe('设置页生成的配置 → 真实进程的权限', () => {
  it('默认（只读）：写工具被拒绝，磁盘上的文件不变', async () => {
    const vault = makeVault('ro', { 'a.md': '# a\n\n原文\n' });
    const results = await session(vault, { allowWrite: false, exclude: [] }, true, [
      { name: 'append_to_note', arguments: { path: 'a.md', content: 'AGENT_WROTE' } },
      { name: 'read_note', arguments: { path: 'a.md' } },
    ]);
    expect(results.get(2).result.isError).toBe(true);
    expect(text(results.get(2))).toContain('只读');
    expect(readFileSync(path.join(vault, 'a.md'), 'utf8')).not.toContain('AGENT_WROTE');
    expect(text(results.get(3))).toContain('原文');
  }, 40_000);

  it('勾选读写 + Pro：写工具真的写进磁盘（此前发布版里永远只读）', async () => {
    const vault = makeVault('rw', { 'a.md': '# a\n\n原文\n' });
    const results = await session(vault, { allowWrite: true, exclude: [] }, true, [
      { name: 'append_to_note', arguments: { path: 'a.md', content: 'AGENT_WROTE' } },
    ]);
    expect(results.get(2).result.isError).toBeUndefined();
    expect(readFileSync(path.join(vault, 'a.md'), 'utf8')).toContain('AGENT_WROTE');
  }, 40_000);

  it('勾选读写但不是 Pro：配置是只读，写不进去，并且错误说的是 Pro 还是只读', async () => {
    const vault = makeVault('nopro', { 'a.md': '# a\n\n原文\n' });
    const results = await session(vault, { allowWrite: true, exclude: [] }, false, [
      { name: 'append_to_note', arguments: { path: 'a.md', content: 'AGENT_WROTE' } },
    ]);
    expect(results.get(2).result.isError).toBe(true);
    expect(readFileSync(path.join(vault, 'a.md'), 'utf8')).not.toContain('AGENT_WROTE');
  }, 40_000);

  it('排除目录经环境变量生效；换大小写与符号链接都绕不过', async () => {
    const vault = makeVault('excl', {
      'Private/s.md': '# s\n\nSECRETBODY\n',
      'open/a.md': '# a\n\n可读\n',
    });
    symlinkSync(path.join(vault, 'Private'), path.join(vault, 'open', 'link'));
    const results = await session(vault, { allowWrite: false, exclude: ['Private'] }, true, [
      { name: 'read_note', arguments: { path: 'Private/s.md' } },
      { name: 'read_note', arguments: { path: 'private/s.md' } },
      { name: 'read_note', arguments: { path: 'open/link/s.md' } },
      { name: 'read_note', arguments: { path: 'open/a.md' } },
    ]);
    for (const id of [2, 3, 4]) {
      expect(results.get(id).result.isError, `请求 ${id}`).toBe(true);
      expect(text(results.get(id))).not.toContain('SECRETBODY');
    }
    expect(text(results.get(5))).toContain('可读');
  }, 40_000);

  it('读写 + 排除目录同时设置：写工具遵守排除目录', async () => {
    const vault = makeVault('both', { 'Private/s.md': '# s\n\n原文\n', 'open.md': '# o\n' });
    const results = await session(vault, { allowWrite: true, exclude: ['Private'] }, true, [
      { name: 'append_to_note', arguments: { path: 'private/s.md', content: 'AGENT_WROTE' } },
      { name: 'append_to_note', arguments: { path: 'open.md', content: 'OK_WROTE' } },
    ]);
    expect(results.get(2).result.isError).toBe(true);
    expect(readFileSync(path.join(vault, 'Private/s.md'), 'utf8')).not.toContain('AGENT_WROTE');
    expect(results.get(3).result.isError).toBeUndefined();
    expect(readFileSync(path.join(vault, 'open.md'), 'utf8')).toContain('OK_WROTE');
    expect(existsSync(path.join(vault, 'Private/s.md'))).toBe(true);
  }, 40_000);
});
