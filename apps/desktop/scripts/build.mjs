/**
 * desktop 构建脚本（UI-01 起 renderer 改由 Vite 负责，见 ADR 0014）。
 *
 * - 主进程 / preload / worker：esbuild → CJS（带 Node 外部依赖）
 * - renderer：Vite → 相对路径的 ESM bundle
 */

import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { build as buildRenderer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const src = path.join(root, 'src');

rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, 'renderer'), { recursive: true });
mkdirSync(path.join(dist, 'workers'), { recursive: true });
mkdirSync(path.join(dist, 'mcp'), { recursive: true });
cpSync(path.join(root, 'resources/icon.png'), path.join(dist, 'icon.png'));

const nodeTarget = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron', 'electron-log'],
  sourcemap: true,
  logLevel: 'warning',
};

await Promise.all([
  build({
    ...nodeTarget,
    entryPoints: [path.join(src, 'main/index.ts')],
    outfile: path.join(dist, 'main/index.cjs'),
  }),
  build({
    ...nodeTarget,
    entryPoints: [path.join(src, 'preload/index.ts')],
    outfile: path.join(dist, 'preload/index.cjs'),
  }),
  // IDX-01：索引库只在 worker 线程里打开，单独打成一个 CJS 入口。
  build({
    ...nodeTarget,
    entryPoints: [path.join(src, 'workers/index-worker.ts')],
    outfile: path.join(dist, 'workers/index-worker.cjs'),
  }),
  // MCP-01：stdio 入口。ADR 0010 用 `ELECTRON_RUN_AS_NODE=1 <二进制> zznote-mcp.js` 启动，
  // 所以它必须是**单文件**且不引 electron（nodeTarget 已把 electron 标为 external，
  // 那条 external 只对主进程有意义；MCP 进程里没人会 require 它）。
  build({
    ...nodeTarget,
    entryPoints: [path.join(src, 'mcp/main.ts')],
    // 必须是 .cjs：产物是 CJS，而根 package.json 有 "type": "module"，
    // 用 .js 会被 Node 当成 ESM 跑，报 'module is not defined'（实测）。
    outfile: path.join(dist, 'mcp/zznote-mcp.cjs'),
    external: [],
  }),
]);

// 使用 Node API：不依赖平台各异的 .bin/vite（Unix shim / Windows .cmd）。
await buildRenderer({
  configFile: path.join(root, 'vite.config.ts'),
  logLevel: 'warn',
});
for (const directory of ['cmaps', 'standard_fonts']) {
  cpSync(
    path.join(root, 'node_modules/pdfjs-dist', directory),
    path.join(dist, 'renderer/pdf-assets', directory),
    { recursive: true, dereference: true },
  );
}

console.log('[build] main / preload / workers（esbuild）+ renderer（vite）已生成');
