/**
 * 评测脚本的运行器（RET-03）。
 *
 * 为什么不直接 `node packages/retrieval/scripts/eval-retrieval.ts`：
 * 本仓的源码用**无扩展名的相对 import**（`./metrics`），这靠打包器/TS 解析器支持；
 * Node 的 `--experimental-strip-types` 只剥类型、不做扩展名解析，遇到 `./metrics`
 * 就 `ERR_MODULE_NOT_FOUND`。给每处 import 补 `.ts` 又会让仓库风格分裂。
 *
 * 所以这里用 esbuild 现场打成单文件再执行——和 `apps/desktop/scripts/build.mjs`
 * 用同一套打包器，产物放临时目录、跑完即删，不污染仓库。
 *
 * 用法：`node scripts/run-eval.mjs [-- eval 脚本的参数]`
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const ENTRY = path.join(ROOT, 'packages/retrieval/scripts/eval-retrieval.ts');

const outDir = mkdtempSync(path.join(os.tmpdir(), 'zz-eval-'));
// 必须 .cjs + CJS 格式：依赖里有 CJS 包（`yaml`）内部用 `require('process')`，
// 打成 ESM 后 esbuild 会生成 `Dynamic require of "process" is not supported` 的桩。
const outfile = path.join(outDir, 'eval-retrieval.cjs');

try {
  // `platform: node` + 外部化 `node:*` 与原生模块（`node:sqlite` 是内置的，不用处理）。
  await build({
    entryPoints: [ENTRY],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    // **打包**第三方依赖（不加 `packages: 'external'`）：产物落在临时目录，
    // 那里解析不到仓库的 node_modules。只有 node: 内置模块保持外部。
    logLevel: 'warning',
  });

  const child = spawn(process.execPath, [outfile, ...process.argv.slice(2)], {
    stdio: 'inherit',
    // 产物在临时目录里跑，所以「仓库根」必须显式传：评测报告要写到 `eval/runs/`，
    // 而且数据集与笔记库的路径都相对仓库根解析。
    env: { ...process.env, ZZNOTE_EVAL_ROOT: ROOT },
  });

  const code = await new Promise((resolve) => {
    child.on('exit', (exitCode) => resolve(exitCode ?? 1));
  });
  process.exitCode = code;
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
