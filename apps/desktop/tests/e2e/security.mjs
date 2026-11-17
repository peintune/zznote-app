/**
 * M0-02 验收：安全基线的三条硬指标。
 * 使用独立临时 userData 与临时笔记库，不碰真实用户数据（02-conventions.md）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zznote-e2e-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# hello\n');
writeFileSync(path.join(work, 'outside.txt'), 'outside vault\n');
symlinkSync(path.join(work, 'outside.txt'), path.join(vault, 'escape-link.txt'));

// VS Code / WorkBuddy 等 Electron 宿主会继承 ELECTRON_RUN_AS_NODE=1，
// 不清掉的话 Electron 会以纯 Node 模式启动，主进程拿不到 electron 模块。
const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

let app;
try {
  app = await electron.launch({
    executablePath: electronPath,
    // npm 分发的 Electron 二进制未签名，且 CI/容器里 Chromium 自身沙箱常不可用。
    // 这些开关只作用于本次测试进程；应用的 webPreferences 仍是 sandbox:true，
    // 验收 1 会直接验证 renderer 拿不到 Node / Electron。
    args: [desktopRoot, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktopRoot,
    env: {
      ...childEnv,
      ZZNOTE_E2E: '1',
      ZZNOTE_USER_DATA: userData,
      ZZNOTE_VAULT_ROOT: vault,
    },
  });

  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => typeof globalThis.zz === 'object');

  // 验收 1：renderer 拿不到 Node / Electron 的任何原始对象。
  const leaked = await page.evaluate(() => ({
    require: typeof globalThis.require,
    process: typeof globalThis.process,
    ipcRenderer: typeof globalThis.ipcRenderer,
  }));
  assert.deepEqual(leaked, {
    require: 'undefined',
    process: 'undefined',
    ipcRenderer: 'undefined',
  });
  console.log('[e2e] ✅ renderer 无 Node / Electron 泄漏');

  // 验收 2：IPC 入参不合法时返回 ZZ_INVALID_INPUT，且合法调用仍可用。
  const invalid = await page.evaluate(() => globalThis.zz.app.echo({ message: 123 }));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, 'ZZ_INVALID_INPUT');
  const valid = await page.evaluate(() => globalThis.zz.app.echo({ message: 'hello' }));
  assert.equal(valid.ok, true);
  assert.equal(valid.data.message, 'hello');
  const info = await page.evaluate(() => globalThis.zz.app.getInfo({}));
  assert.equal(info.ok, true);
  assert.equal(info.data.product, 'zznote');
  console.log('[e2e] ✅ IPC 入参校验返回 ZZ_INVALID_INPUT');

  // 验收 3：../ 越界（编码斜杠绕过 URL 规范化）与符号链接逃逸都返回 403。
  const escaped = await app.evaluate(async ({ net }) => {
    const response = await net.fetch('zznote-file://vault/..%2Foutside.txt');
    return response.status;
  });
  assert.equal(escaped, 403);
  const symlinkEscaped = await app.evaluate(async ({ net }) => {
    const response = await net.fetch('zznote-file://vault/escape-link.txt');
    return response.status;
  });
  assert.equal(symlinkEscaped, 403);
  const allowed = await app.evaluate(async ({ net }) => {
    const response = await net.fetch('zznote-file://vault/note.md');
    return response.status;
  });
  assert.equal(allowed, 200);
  console.log('[e2e] ✅ zznote-file:// 路径与符号链接越界均返回 403');

  console.log('[e2e] 三项验收全部通过');
} finally {
  if (app) await app.close();
  rmSync(work, { recursive: true, force: true });
}
