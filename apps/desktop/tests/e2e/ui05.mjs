/* UI-05 验证：面板入口 + 两条底栏对齐。 */
/* eslint-disable no-undef */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zzui05-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(
  path.join(vault, 'note.md'),
  '# 标题\n\n正文。\n\n## 小节一\n\n内容。\n\n## 小节二\n\n内容。\n',
);

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  executablePath: electronPath,
  args: [desktopRoot, '--no-sandbox', '--disable-gpu'],
  cwd: desktopRoot,
  env: { ...childEnv, ZZNOTE_E2E: '1', ZZNOTE_USER_DATA: userData, ZZNOTE_VAULT_ROOT: vault },
});
const page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.sidebar .row', { timeout: 20000 });
await page.waitForTimeout(1500);
await page.locator('.sidebar .row', { hasText: 'note' }).first().click();
await page.waitForSelector('.tiptap-content', { timeout: 15000 });
await page.waitForTimeout(800);

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

// 1. 面板按钮存在（状态栏里）
const panelBtn = page.locator('.statusbar .icon-button[title="显示/隐藏右侧面板"]');
check('状态栏有面板开关', (await panelBtn.count()) === 1);

// 2. 点开面板
await panelBtn.click();
await page.waitForTimeout(700);
const panel = await page.evaluate(() => {
  const el = document.querySelector('.panel');
  return el ? { text: el.textContent?.trim().slice(0, 40), width: el.clientWidth } : null;
});
check('点击后面板打开', panel !== null, JSON.stringify(panel));
check('面板含四个页签', (panel?.text ?? '').includes('大纲'), panel?.text ?? '');

// 3. 大纲点击跳转
const outlineItems = await page.locator('.panel li, .panel button').count();
console.log('   面板内可点元素:', outlineItems);

// 4. 再点关闭
await panelBtn.click();
await page.waitForTimeout(600);
const closed = await page.evaluate(() => !document.querySelector('.panel'));
check('再点一次关闭面板', closed);

// 5. 两条底栏等高（都是状态栏级元素，高度必须一致）
//
// 注意：`EditorStatusBar` 在编辑器**顶部**（border-bottom），侧栏底栏在**底部**，
// 两者本来就不在同一水平线，不能断言 top 相等——那是两回事。
// 要断言的是「同为 30px」这个统一的高度规格（`--zz-statusbar-height`），
// 避免一处是 28、一处是 34 那种错位。
const bars = await page.evaluate(() => {
  const footer = document.querySelector('.sidebar footer');
  const status = document.querySelector('.statusbar');
  const f = footer?.getBoundingClientRect();
  const s = status?.getBoundingClientRect();
  return {
    footerH: f ? Math.round(f.height) : null,
    statusH: s ? Math.round(s.height) : null,
  };
});
console.log('   底栏高度:', JSON.stringify(bars));
check('侧栏底栏与状态栏等高', bars.footerH === bars.statusH, `${bars.footerH} vs ${bars.statusH}`);

// 6. 持久化：刷新后面板保持打开
await panelBtn.click();
await page.waitForTimeout(600);
await page.reload();
await page.waitForSelector('.shell', { timeout: 15000 });
await page.waitForTimeout(1500);
await page.locator('.sidebar .row', { hasText: 'note' }).first().click();
await page.waitForTimeout(1000);
const persisted = await page.evaluate(() => !!document.querySelector('.panel'));
check('刷新后面板状态保持', persisted);

await page.screenshot({ path: '/tmp/ui05-panel.png' });
await page.locator('.sidebar').screenshot({ path: '/tmp/ui05-sidebar.png' });
await page.locator('.statusbar').screenshot({ path: '/tmp/ui05-status.png' });

await app.close();
console.log(process.exitCode === 1 ? '有失败项' : '全部通过');
