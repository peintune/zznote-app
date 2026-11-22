/* eslint-disable no-undef -- page.evaluate / waitForFunction 在渲染进程里运行 */
/**
 * UI-10 E2E：首次启动的数据去向说明与匿名统计选择。
 *
 * 验证四件事，缺一件这个功能就没有意义：
 * 1. 没回答之前，遥测是关闭的，**不会有任何请求发给平台**；
 * 2. 选「不发送」→ 不发请求，重启后不再问，设置里也是关闭；
 * 3. 选「发送」→ 重启后不再问，设置里是开启，之后确实会发；
 * 4. Esc、点遮罩都不能「关掉」对话框：关掉不等于回答。
 *
 * 平台用一个记录请求的假服务器代替，`fetch` 被改写到它那里（与 plt09 同一做法）。
 * 重启复用同一份用户目录，所以这里自己管启动，不用会清目录的 `launchApp`。
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const requests = [];
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  requests.push({ path: req.url, body: raw ? JSON.parse(raw) : {} });
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(req.url.startsWith('/telemetry/') ? { ok: true } : {}));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const work = mkdtempSync(path.join(os.tmpdir(), 'zz-ui10-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, '示例.md'), '# 示例\n\n正文。\n');
const prefFile = path.join(userData, 'telemetry-enabled.json');

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

async function launch() {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktopRoot,
    env: {
      ...childEnv,
      ZZNOTE_E2E: '1',
      ZZNOTE_E2E_FIRST_RUN: '1',
      ZZNOTE_USER_DATA: userData,
      ZZNOTE_VAULT_ROOT: vault,
    },
  });
  await app.evaluate((_electron, target) => {
    const original = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      original(
        String(url).replace(
          'https://supabase-proxy.runjam.app/functions/v1/platform/zznote',
          target,
        ),
        init,
      );
  }, base);
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => typeof globalThis.zz === 'object');
  return { app, page };
}

const telemetryRequests = () => requests.filter((r) => r.path.startsWith('/telemetry/'));
const dialog = (page) => page.locator('dialog.first-run');

/** 每个阶段用不同的日期：同一天第二次 `daily.open` 不会再产生 `note_created`，用同一天会让「开启后有请求」的断言空转。 */
const day = (n) => `2031-01-0${n}`;

try {
  // ── 1. 第一次启动：对话框出现，说明发什么与不发什么；回答之前遥测是关闭的 ──
  let { app, page } = await launch();
  await dialog(page).waitFor({ state: 'visible', timeout: 15_000 });
  const text = await dialog(page).innerText();
  for (const needle of [
    '会发送',
    '不会发送',
    '笔记的内容和标题',
    '文件名与文件所在的路径',
    '设置 → 隐私',
  ]) {
    assert.ok(text.includes(needle), `说明里应有「${needle}」`);
  }
  const first = await page.evaluate(() => globalThis.zz.telemetry.status({}));
  assert.equal(first.data.enabled, false, '回答之前遥测必须是关闭的');
  assert.equal(first.data.decided, false);
  assert.equal(existsSync(prefFile), false, '没回答不应写偏好文件');
  console.log('[e2e] ✅ 首次启动出现说明；回答之前遥测关闭、没有偏好文件');

  // ── 2. 两个按钮权重相同（同样大小、同样样式）──
  const [noBox, yesBox] = await Promise.all([
    dialog(page).getByRole('button', { name: '不发送', exact: true }).boundingBox(),
    dialog(page).getByRole('button', { name: '发送', exact: true }).boundingBox(),
  ]);
  assert.ok(Math.abs(noBox.width - yesBox.width) < 2 && Math.abs(noBox.height - yesBox.height) < 2);
  const styles = await dialog(page)
    .locator('.choices button')
    .evaluateAll((els) =>
      els.map((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).color}`),
    );
  assert.equal(styles.length, 2);
  assert.equal(styles[0], styles[1], '两个按钮底色与文字色必须一样，不能用主色去推「发送」');
  console.log('[e2e] ✅ 「不发送」与「发送」大小、样式一致');

  // ── 3. 模态：对话框之外的界面点不到 ──
  // 点击落在遮罩上时，`elementFromPoint` 返回的是对话框本身；没有模态则会返回底下的侧栏元素。
  const underDialog = await page.evaluate(() => {
    const el = document.elementFromPoint(120, 150);
    return { insideDialog: el?.closest('dialog.first-run') !== null, tag: el?.tagName ?? null };
  });
  assert.equal(underDialog.insideDialog, true, `遮罩应拦住点击，实际点到了 ${underDialog.tag}`);

  // ── 4. Esc 与点遮罩都不能关掉：关掉不等于回答 ──
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.equal(await dialog(page).isVisible(), true, 'Esc 不应关闭');
  await page.mouse.click(5, 5);
  await page.waitForTimeout(300);
  assert.equal(await dialog(page).isVisible(), true, '点遮罩不应关闭');
  assert.equal(existsSync(prefFile), false, '没点按钮不应落盘');
  console.log('[e2e] ✅ 模态拦住外面的点击；Esc 与点遮罩都不会关闭，也不会替用户做选择');

  // ── 5. 选「不发送」：落盘 false，之后做了会产生事件的操作也没有任何请求 ──
  await dialog(page).getByRole('button', { name: '不发送', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached', timeout: 10_000 });
  assert.deepEqual(JSON.parse(readFileSync(prefFile, 'utf8')), { enabled: false });
  const made = await page.evaluate((date) => globalThis.zz.daily.open({ date }), day(1));
  assert.equal(made.data.created, true, '这一步确实产生了「新建笔记」事件，只是不该被发送');
  await page.waitForTimeout(2000);
  assert.equal(telemetryRequests().length, 0, '选了不发送就不能有任何遥测请求');
  console.log('[e2e] ✅ 选「不发送」：落盘 false，产生了事件但没有任何请求');

  // ── 6. 重启：不再问；状态是「选过、关闭」──
  await app.close();
  ({ app, page } = await launch());
  await page.waitForSelector('.sidebar', { timeout: 15_000 });
  await page.waitForTimeout(1500);
  assert.equal(await dialog(page).count(), 0, '选过之后重启不应再问');
  const afterNo = await page.evaluate(() => globalThis.zz.telemetry.status({}));
  assert.deepEqual([afterNo.data.enabled, afterNo.data.decided], [false, true]);
  assert.equal(telemetryRequests().length, 0);
  console.log('[e2e] ✅ 重启后不再问，状态是「选过、关闭」');

  // ── 7. 在设置里改成发送：这时才真的发请求；请求里没有笔记内容或路径 ──
  await page.locator('.sidebar footer').getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('.settings .nav-item', { hasText: '隐私' }).click();
  await page.getByLabel('发送匿名使用统计', { exact: true }).check();
  const made2 = await page.evaluate((date) => globalThis.zz.daily.open({ date }), day(2));
  assert.equal(made2.data.created, true);
  await waitFor(() => requests.some((r) => r.path === '/telemetry/events'), '开启之后应有事件请求');
  const sent = requests.find((r) => r.path === '/telemetry/events');
  assert.ok(
    sent.body.events.some((e) => e.event_name === 'note_created'),
    '应包含 note_created',
  );
  assert.doesNotMatch(
    JSON.stringify(sent.body),
    /示例|正文|2031|vault|zz-ui10|userData/,
    '请求里不能有笔记内容、日期文件名或路径',
  );
  console.log('[e2e] ✅ 在设置里开启后才发请求，请求里没有笔记内容或路径');
  await app.close();

  // ── 8. 全新用户目录，选「发送」：落盘 true、重启不再问、仍是开启 ──
  rmSync(prefFile, { force: true });
  requests.length = 0;
  ({ app, page } = await launch());
  await dialog(page).waitFor({ state: 'visible', timeout: 15_000 });
  await dialog(page).getByRole('button', { name: '发送', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached', timeout: 10_000 });
  assert.deepEqual(JSON.parse(readFileSync(prefFile, 'utf8')), { enabled: true });
  const afterYes = await page.evaluate(() => globalThis.zz.telemetry.status({}));
  assert.deepEqual([afterYes.data.enabled, afterYes.data.decided], [true, true]);
  await app.close();
  ({ app, page } = await launch());
  await page.waitForSelector('.sidebar', { timeout: 15_000 });
  await page.waitForTimeout(1500);
  assert.equal(await dialog(page).count(), 0, '选过之后重启不应再问');
  assert.equal((await page.evaluate(() => globalThis.zz.telemetry.status({}))).data.enabled, true);
  console.log('[e2e] ✅ 选「发送」：落盘 true，重启后不再问、仍是开启');
  await app.close();

  // ── 8b. 键盘：焦点默认在「不发送」上，直接按回车得到的是不发送，不是同意 ──
  rmSync(prefFile, { force: true });
  ({ app, page } = await launch());
  await dialog(page).waitFor({ state: 'visible', timeout: 15_000 });
  const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
  assert.equal(focused, '不发送', '对话框打开时焦点应在「不发送」上');
  await page.keyboard.press('Enter');
  await dialog(page).waitFor({ state: 'detached', timeout: 10_000 });
  assert.deepEqual(JSON.parse(readFileSync(prefFile, 'utf8')), { enabled: false });
  assert.equal((await page.evaluate(() => globalThis.zz.telemetry.status({}))).data.enabled, false);
  console.log('[e2e] ✅ 键盘：焦点默认在「不发送」，回车 = 不发送，不会误同意');
  await app.close();

  // ── 9. 偏好写不进去：开启被撤回，对话框留着并说明（不能「界面说没记下，遥测却开着」）──
  rmSync(prefFile, { force: true });
  mkdirSync(prefFile);
  ({ app, page } = await launch());
  await dialog(page).waitFor({ state: 'visible', timeout: 15_000 });
  await dialog(page).getByRole('button', { name: '发送', exact: true }).click();
  await dialog(page).getByText('没有记下你的选择').waitFor({ timeout: 10_000 });
  assert.equal(await dialog(page).isVisible(), true, '没记下时对话框应留着');
  const failed = await page.evaluate(() => globalThis.zz.telemetry.status({}));
  assert.deepEqual([failed.data.enabled, failed.data.decided], [false, false], '没记下就不能开着');
  console.log('[e2e] ✅ 偏好写不进去：提示、对话框留着、遥测没有被打开');
  await app.close();

  console.log('\n[e2e] UI-10 全部通过');
} finally {
  await new Promise((resolve) => server.close(resolve));
  server.closeAllConnections?.();
  rmSync(work, { recursive: true, force: true });
}

async function waitFor(condition, message, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
