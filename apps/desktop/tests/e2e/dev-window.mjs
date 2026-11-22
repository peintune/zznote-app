/**
 * 开发版窗口的身份标识。
 *
 * 这条测试守的是一个**容易被误判为「功能没做」**的场景：
 * 本机 `/Applications` 里装着旧版 v2.6.0（产品名同样是「知周AI笔记」），
 * 开发版窗口与它长得一样、标题也一样，于是开发者跑完 `pnpm dev` 看到
 * 屏幕上的旧窗口，会以为新功能没生效。
 *
 * 所以开发版窗口标题必须带「（开发版）」。这不是装饰，是排障依据。
 *
 * 注意 `page-title-updated`：只看 `new BrowserWindow({ title })` 是不够的，
 * 渲染进程的 `<title>` 会把它覆盖回去——所以要断言的是**加载完之后**的标题。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zzdevwin-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# 笔记\n\n内容。\n');

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const childEnv = { ...process.env, ZZNOTE_DEV: '1' };
delete childEnv.ELECTRON_RUN_AS_NODE;

const app = await electron.launch({
  executablePath: electronPath,
  args: [desktopRoot, '--no-sandbox', '--disable-gpu'],
  cwd: desktopRoot,
  env: { ...childEnv, ZZNOTE_USER_DATA: userData, ZZNOTE_VAULT_ROOT: vault },
});
const page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.sidebar .row', { timeout: 20000 });
// 等页面完全加载：`<title>` 的覆盖发生在加载过程中，太早读会读到旧值。
await page.waitForTimeout(2500);

const title = await app.evaluate(async ({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows().find(
    (w) => !w.webContents.getURL().includes('view=capture'),
  );
  return win ? win.getTitle() : '(无窗口)';
});
console.log(`   窗口标题: ${JSON.stringify(title)}`);
check('开发版标题带「（开发版）」后缀', title.includes('开发版'), title);
check('标题仍包含应用名', title.includes('知周AI笔记'), title);

await app.close();
rmSync(work, { recursive: true, force: true });
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ 开发版窗口标识通过');
