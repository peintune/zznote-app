/**
 * MCP 打包产物必须能启动并完成握手（MCP-04）。
 *
 * 为什么需要它：`packages/mcp` 的单测直接 import 源码，通过 vitest 的转换，看不到
 * esbuild 打成单个 CJS 之后的行为。MCP-01 当时手动跑过一次打包冒烟，之后没有任何
 * 自动化检查，MCP-02 在 `tools-write.ts` 里加了 `await import('@zznote/core')`，
 * 产物就从此启动即崩（`TypeError: Class2 is not a constructor`），单测、`pnpm check`、
 * CI 全绿，直到人工再跑一次才发现。
 *
 * 原因（已用对照实验证实，见 ADR 0096）：esbuild 打 CJS 时，只要某个模块会被
 * 动态 `import()` 到，就必须把它连同它的整条依赖子树包进懒初始化函数（`__esm`）。
 * `@zznote/core` 被动态引入后，被它拖进来的 zod 也被包成懒初始化，而 MCP SDK 在模块
 * 顶层就调用 `z.custom()`，此时 zod 还没初始化。
 *
 * 做法：用与 `apps/desktop/scripts/build.mjs` 相同的参数构建真实入口，起真实子进程，
 * 走 stdio 握手并调一次工具。构建约 0.5 秒，不需要先跑完整的 `pnpm build`
 * （那还要构建 renderer，要几十秒）。
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// esbuild 只装在 apps/desktop 里（与 desktop-build.test.mjs 同一做法），不给根目录新增依赖。
const { build } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))(
  'esbuild',
);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const buildScript = readFileSync(path.join(repoRoot, 'apps/desktop/scripts/build.mjs'), 'utf8');

let workDir;
let bundle;
let vault;

/** 与 build.mjs 里的 `nodeTarget` 保持一致（下面有一条测试守着这一点）。 */
const NODE_TARGET = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron', 'electron-log'],
  logLevel: 'error',
};

beforeAll(async () => {
  workDir = mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-bundle-'));
  bundle = path.join(workDir, 'zznote-mcp.cjs');
  vault = path.join(workDir, 'vault');
  mkdirSync(vault);
  writeFileSync(path.join(vault, 'a.md'), '# 测试笔记\n\n独特词PINEAPPLE。\n');

  await build({
    ...NODE_TARGET,
    entryPoints: [path.join(repoRoot, 'apps/desktop/src/mcp/main.ts')],
    absWorkingDir: repoRoot,
    outfile: bundle,
    external: [...NODE_TARGET.external],
  });
}, 60_000);

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

/** 向子进程发 JSON-RPC 请求，按 id 收响应；进程提前退出就带着 stderr 报错。 */
function rpc(child, messages, expectedIds) {
  return new Promise((resolve, reject) => {
    const results = new Map();
    let buffer = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`等待响应超时。stderr：${stderr.slice(0, 600)}`));
    }, 20_000);
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (message.id !== undefined) results.set(message.id, message);
        if (expectedIds.every((id) => results.has(id))) {
          clearTimeout(timer);
          resolve(results);
        }
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!expectedIds.every((id) => results.has(id))) {
        reject(new Error(`MCP 进程提前退出（code ${code}）。stderr：${stderr.slice(0, 600)}`));
      }
    });
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  });
}

describe('MCP 打包产物', () => {
  it('能启动、握手、列出工具并完成一次读取', async () => {
    // 索引由 App 维护，没有索引时搜索返回空。这里用 read_note（读磁盘）证明
    // 「协议握手 → 工具注册 → 工具执行 → 结果序列化」整条链路是通的。
    const child = spawn(process.execPath, [bundle, '--vault', vault], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    try {
      const results = await rpc(
        child,
        [
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'bundle-test', version: '1' },
            },
          },
          { jsonrpc: '2.0', method: 'notifications/initialized' },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'read_note', arguments: { path: 'a.md' } },
          },
        ],
        [1, 2, 3],
      );

      expect(results.get(1).result.serverInfo.name).toBe('zznote');

      const names = results.get(2).result.tools.map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(['search_notes', 'read_note', 'create_note']));

      const read = results.get(3).result;
      expect(read.isError).toBeUndefined();
      expect(read.content[0].text).toContain('PINEAPPLE');
    } finally {
      child.kill();
    }
  }, 30_000);

  it('入口与打包脚本里不含动态 import（会让 zod 被包成懒初始化而启动即崩）', () => {
    // 辅助项，不是主守卫。主守卫是上面的启动测试：它测的是产物本身，不管崩溃从哪来。
    // 这条只扫 MCP 自己的两个目录，目的是在出问题时直接指出「是这类写法」。
    // 它覆盖不到 `packages/core`、`packages/index` 等被打进产物的其它包：
    // 那里新增的动态 import 同样可能把 zod 拖进懒初始化，只有启动测试能抓住。
    const offenders = [];
    for (const dir of ['packages/mcp/src', 'apps/desktop/src/mcp']) {
      walk(path.join(repoRoot, dir), (file) => {
        const text = readFileSync(file, 'utf8');
        if (/\bimport\s*\(\s*['"`]/.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))) {
          offenders.push(path.relative(repoRoot, file));
        }
      });
    }
    expect(offenders, `这些文件含动态 import()，见 ADR 0096：${offenders.join(', ')}`).toEqual([]);
  });

  it('测试里的构建参数与 build.mjs 的 nodeTarget 一致', () => {
    // 两边漂移了，上面的测试就不再代表真实产物。
    const block = /const nodeTarget = \{([\s\S]*?)\};/.exec(buildScript)?.[1] ?? '';
    for (const expected of [
      "platform: 'node'",
      "target: 'node24'",
      "format: 'cjs'",
      'bundle: true',
    ]) {
      expect(block, `build.mjs 的 nodeTarget 里没有 ${expected}`).toContain(expected);
    }
    expect(block).toContain("external: ['electron', 'electron-log']");
  });
});

function walk(dir, visit) {
  for (const entry of readdirSyncSafe(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else if (/\.(ts|mjs|cjs|js)$/.test(entry.name)) visit(full);
  }
}

function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
