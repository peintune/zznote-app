/**
 * 类型检查分两个 project：
 * - 根：packages/*、tests/* 等纯 Node 代码，lib 只有 ES2023（不允许用 DOM）。
 * - apps/desktop：renderer 需要 DOM 类型，主进程/preload 需要 Node 类型。
 *
 * UI-01 起 desktop 项目里含 `.vue`，`tsc` 无法解析 SFC，改用 `vue-tsc`
 * （它是 tsc 的超集，对纯 .ts 项目行为一致）。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 按平台取 node_modules/.bin 下的可执行文件。 */
function bin(name) {
  return path.join(
    root,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? `${name}.cmd` : name,
  );
}

const projects = [
  { project: 'tsconfig.json', tool: bin('tsc') },
  // renderer 含 SFC，必须用 vue-tsc；主进程与 preload 也在同一 project 里。
  { project: 'apps/desktop/tsconfig.json', tool: bin('vue-tsc') },
];

for (const { project, tool } of projects) {
  console.log(`[types] ${project}`);
  const result = spawnSync(tool, ['--noEmit', '-p', project], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error || result.status !== 0) {
    console.error(`[types] ${project} 未通过`);
    process.exit(result.status ?? 1);
  }
}
