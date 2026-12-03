/**
 * E2E 启动夹具（共享）。
 *
 * 抽出来的原因：`ui-shell.mjs` 与 `viewers.mjs` 都要「建临时笔记库 → 起 Electron →
 * 等 `window.zz` 就绪 → 收尾清理」。这段样板重复两遍很容易漏掉
 * `delete ELECTRON_RUN_AS_NODE`（ADR 0003 记录过这个坑，漏了就整个起不来）。
 *
 * 每个测试文件用独立实例：共享一个实例会让上一个用例的标签页、索引状态互相污染，
 * 排查失败时很难判断是谁的锅。代价是慢 1–2 秒，值得。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

/**
 * 起一个隔离的 Electron 实例。
 *
 * @param {object} options
 * @param {string} options.prefix 临时目录前缀，便于失败后定位是谁留下的。
 * @param {(vault: string) => void} [options.seed] 启动前往笔记库里写内容的回调。
 * @param {Record<string, string>} [options.extraEnv] 额外的环境变量（如 `ZZNOTE_E2E_FIRST_RUN`）。
 * @returns {Promise<{ app: import('playwright').ElectronApplication, page: import('playwright').Page, vault: string, work: string, close: () => Promise<void> }>}
 */
export async function launchApp({ prefix = 'zznote-e2e-', seed, extraEnv = {} } = {}) {
  const work = mkdtempSync(path.join(os.tmpdir(), prefix));
  const userData = path.join(work, 'userData');
  const vault = path.join(work, 'vault');
  mkdirSync(userData, { recursive: true });
  mkdirSync(vault, { recursive: true });

  if (seed) seed(vault);

  // Electron 宿主会继承 ELECTRON_RUN_AS_NODE=1，必须清掉（ADR 0003）。
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktopRoot,
    env: {
      ...childEnv,
      ZZNOTE_E2E: '1',
      ZZNOTE_USER_DATA: userData,
      ZZNOTE_VAULT_ROOT: vault,
      ...extraEnv,
    },
  });

  let page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  if (new URL(page.url()).searchParams.has('view')) {
    const auxiliary = page;
    page =
      app.windows().find((candidate) => candidate !== auxiliary) ??
      (await app.waitForEvent('window', (candidate) => candidate !== auxiliary));
    await page.waitForLoadState('domcontentloaded');
  }
  await page.waitForFunction(() => typeof globalThis.zz === 'object');

  return {
    app,
    page,
    vault,
    work,
    async close() {
      await app.close();
      rmSync(work, { recursive: true, force: true });
    },
  };
}

/** 写一个 Markdown 笔记（同步版，用于 seed）。 */
export function seedNote(vault, relPath, content) {
  const target = path.join(vault, relPath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}
