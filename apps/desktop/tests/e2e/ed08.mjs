/* eslint-disable no-undef -- page.evaluate / waitForFunction 在渲染进程里运行 */
/**
 * ED-08 E2E：快速记录小窗。
 *
 * 之前的 `notes.mjs` 只直接调 `capture.append` 这个 IPC，从没点过界面上的按钮，
 * 所以「侧栏快速记录按钮调 window.prompt，在 Electron 里根本不能用」一直没被发现。
 * 这里驱动的是真实小窗与真实按钮。
 *
 * 全局快捷键本身在 E2E 里不注册（不能占用开发者机器上真实的 Alt+Space），
 * 所以「按键触发」不在这里测；触发后的行为（显示/聚焦/记录/收起）通过 `capture.open` 覆盖，
 * 两者调用的是同一个 `window.show()`。
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp, seedNote } from './harness.mjs';

const { app, page, vault, close } = await launchApp({
  prefix: 'zz-ed08-',
  seed: (v) => seedNote(v, '已有.md', '# 已有\n'),
});

/** 找小窗（URL 带 view=capture），等它加载完。 */
async function captureWindow() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = app.windows().find((win) => win.url().includes('view=capture'));
    if (found) {
      await found.waitForLoadState('domcontentloaded');
      await found.waitForFunction(() => typeof globalThis.zz === 'object');
      return found;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('没找到快速记录小窗');
}

/** 主进程里读小窗是否可见。 */
const captureVisible = () =>
  app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('view=capture'),
    );
    return Boolean(win && !win.isDestroyed() && win.isVisible());
  });

/** 等小窗收起（保存或 Esc 之后）；到时间仍可见就失败。比睡一个固定时长更不容易偶发。 */
async function waitForCaptureHidden(timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await captureVisible())) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('小窗应已收起');
}

const inboxFile = () => path.join(vault, '收集箱');

/**
 * 等收集箱文件里真的出现某段文字。
 * 不能等「收集箱目录存在」：目录先于文件出现（原子写是先写临时文件再改名），
 * 只等目录会在读文件时偶发 ENOENT。等的必须是接下来要断言的那个事实本身。
 */
async function waitForInboxText(file, text, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (readFileSync(file, 'utf8').includes(text)) return;
    } catch {
      // 文件还没出现，继续等。
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`等了 ${timeoutMs}ms，收集箱里仍没有「${text}」`);
}
const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

try {
  // ── 1. 侧栏的「快速记录」按钮在 Electron 里真的能用（此前会抛 prompt() is not supported）──
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message)));

  await page.getByRole('button', { name: /更多/ }).first().click();
  await page.getByText('快速记录', { exact: true }).first().click();

  const win = await captureWindow();
  await win.waitForFunction(() => document.querySelector('textarea') !== null);
  assert.equal(await captureVisible(), true, '点侧栏按钮后小窗应显示');
  assert.deepEqual(pageErrors, [], `点按钮不应有页面错误：${pageErrors[0] ?? ''}`);
  console.log('[e2e] ✅ 侧栏「快速记录」按钮能唤出小窗（此前抛 prompt() is not supported）');

  // ── 2. 小窗里：提示记到哪个库，输入框已聚焦，空内容不能保存 ──
  assert.ok((await win.locator('.where').innerText()).includes('收集箱'), '应说明记到收集箱');
  assert.equal(
    await win.evaluate(() => document.activeElement?.tagName),
    'TEXTAREA',
    '输入框应已聚焦',
  );
  assert.equal(await win.locator('button.save').isDisabled(), true, '空内容时保存按钮禁用');
  await win.keyboard.press('Enter');
  assert.equal(existsSync(inboxFile()), false, '空内容按回车不应创建收集箱');
  console.log('[e2e] ✅ 小窗聚焦、提示去向、空内容不能保存');

  // ── 3. Enter 保存并收起；写入的是当天收集箱的列表项；主窗口树能看到它 ──
  await win.keyboard.type('第一条想法');
  await win.keyboard.press('Enter');
  const file = path.join(inboxFile(), `${today()}.md`);
  await waitForInboxText(file, '- 第一条想法');
  await waitForCaptureHidden();
  console.log('[e2e] ✅ Enter 保存到当天收集箱并收起小窗');

  // ── 4. 再次唤出：输入框是空的（不残留上次内容），多次记录都保留（追加不覆盖）──
  await page.evaluate(() => globalThis.zz.capture.open({}));
  const again = await captureWindow();
  await again.waitForFunction(() => document.querySelector('textarea')?.value === '');
  await again.keyboard.type('第二条想法');
  await again.keyboard.press('Enter');
  await waitForInboxText(file, '第二条想法');
  const content = readFileSync(file, 'utf8');
  assert.ok(content.includes('- 第一条想法') && content.includes('- 第二条想法'), '两条都应保留');
  console.log('[e2e] ✅ 再次唤出输入框为空，多次记录追加不覆盖');

  // ── 5. Shift+Enter 换行不保存；保存时多行压成一行 ──
  await page.evaluate(() => globalThis.zz.capture.open({}));
  const multi = await captureWindow();
  await multi.waitForFunction(() => document.querySelector('textarea')?.value === '');
  await multi.keyboard.type('上半句');
  await multi.keyboard.press('Shift+Enter');
  await multi.keyboard.type('下半句');
  assert.equal(await captureVisible(), true, 'Shift+Enter 不应保存或收起');
  assert.ok((await multi.locator('textarea').inputValue()).includes('\n'), '应换行');
  await multi.keyboard.press('Enter');
  await waitForInboxText(file, '- 上半句 下半句');
  console.log('[e2e] ✅ Shift+Enter 换行，保存时压成一行');

  // ── 6. Esc 放弃：不写入、收起 ──
  const before = readFileSync(file, 'utf8');
  await page.evaluate(() => globalThis.zz.capture.open({}));
  const esc = await captureWindow();
  await esc.waitForFunction(() => document.querySelector('textarea')?.value === '');
  await esc.keyboard.type('不要保存这句');
  await esc.keyboard.press('Escape');
  await waitForCaptureHidden();
  assert.equal(readFileSync(file, 'utf8'), before, 'Esc 不应写入');
  console.log('[e2e] ✅ Esc 放弃：不写入、收起');

  // ── 7. 主窗口重新聚焦时文件树刷新，用户能看到刚建的「收集箱」 ──
  await page.bringToFront().catch(() => undefined);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('收集箱', { exact: true }).first().waitFor({ timeout: 10_000 });
  console.log('[e2e] ✅ 主窗口聚焦后文件树显示新建的收集箱');

  // ── 8. 设置：开关落盘；E2E 里不真注册，registered 为 false 且开关状态保持 ──
  const prefs = await page.evaluate(() => globalThis.zz.capture.getPrefs({}));
  assert.equal(prefs.ok, true);
  assert.equal(prefs.data.globalShortcut, true, '默认开启');
  const off = await page.evaluate(() => globalThis.zz.capture.setPrefs({ globalShortcut: false }));
  assert.equal(off.data.globalShortcut, false);
  const reread = await page.evaluate(() => globalThis.zz.capture.getPrefs({}));
  assert.equal(reread.data.globalShortcut, false, '关闭应保持');
  const prefsPath = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
  assert.equal(
    JSON.parse(readFileSync(path.join(prefsPath, 'capture-prefs.json'), 'utf8')).globalShortcut,
    false,
    '关闭应落盘',
  );
  await page.evaluate(() => globalThis.zz.capture.setPrefs({ globalShortcut: true }));
  console.log('[e2e] ✅ 设置开关可切换并落盘');

  // ── 9. 契约：非法入参被拒绝 ──
  const bad = await page.evaluate(() => globalThis.zz.capture.setPrefs({ globalShortcut: 'yes' }));
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'ZZ_INVALID_INPUT');
  const empty = await page.evaluate(() => globalThis.zz.capture.append({ text: '' }));
  assert.equal(empty.ok, false);
  console.log('[e2e] ✅ 非法入参被拒绝');

  console.log('\n[e2e] ED-08 全部通过');
} finally {
  await close();
}
