/**
 * UI-07 验收：未保存改动不能无声丢失。
 *
 * 自审发现的最高危问题——点 × 关标签、切换笔记都不检查 `dirty`，
 * 改动直接消失且没有任何提示。这个脚本覆盖三个分支（保存/不保存/取消）
 * 与冲突提示文案。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zzui07-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'a.md'), '# A\n\n原始内容\n');
writeFileSync(path.join(vault, 'b.md'), '# B\n\n另一篇\n');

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
await page.waitForTimeout(1800);

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

/** 打开一篇并追加文字，制造未保存改动。 */
async function typeInto(name, text) {
  await page.locator(`[data-path="${name}.md"]`).click();
  await page.waitForSelector('.tiptap-content', { timeout: 15000 });
  await page.waitForTimeout(700);
  await page.locator('.tiptap-content p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
  await page.waitForTimeout(600);
}

const dialog = () => page.locator('[role="dialog"]');

// ---- 1. 关标签 → 取消：内容应保留 ----
await typeInto('a', '【改动一】');
await page.locator('.tab .close').first().click();
await page.waitForTimeout(600);
check(
  '关标签弹出确认框',
  (await dialog().count()) === 1,
  await dialog()
    .innerText()
    .catch(() => ''),
);

await dialog().locator('button', { hasText: '取消' }).click();
await page.waitForTimeout(500);
check('取消后标签还在', (await page.locator('.tab').count()) === 1);
const stillDirty = await page.evaluate(() => !!document.querySelector('.tab .dirty'));
check('取消后仍是未保存状态', stillDirty);

// ---- 2. 关标签 → 保存并继续：落盘且标签关闭 ----
await page.locator('.tab .close').first().click();
await page.waitForTimeout(500);
await dialog().locator('button', { hasText: '保存并继续' }).click();
await page.waitForTimeout(1500);
const diskA = readFileSync(path.join(vault, 'a.md'), 'utf8');
check('保存并继续后落盘', diskA.includes('改动一'), JSON.stringify(diskA.slice(-25)));
check('保存并继续后标签关闭', (await page.locator('.tab').count()) === 0);

// ---- 3. 切笔记 → 不保存：改动应被丢弃，且能切过去 ----
// 先确保 b 也开着，这样「切到 b」是真的切换（不是从空态打开）。
await page.locator('[data-path="b.md"]').click();
await page.waitForTimeout(800);
await typeInto('a', '【改动二】');
await page.locator('[data-path="b.md"]').click();
await page.waitForTimeout(800);
check('切笔记弹出确认框', (await dialog().count()) === 1);

await dialog().locator('button', { hasText: '不保存' }).click();
await page.waitForTimeout(1200);
const nowOn = await page.evaluate(() => {
  const el = document.querySelector('.tab.active');
  return el?.textContent?.trim() ?? null;
});
check('不保存后已切到 b', nowOn?.includes('b') === true, nowOn ?? 'none');
const diskA2 = readFileSync(path.join(vault, 'a.md'), 'utf8');
check('不保存的改动确实没落盘', !diskA2.includes('改动二'), JSON.stringify(diskA2.slice(-25)));

// ---- 4. 切笔记 → 保存并继续：应该保存的是**上一篇** ----
await typeInto('b', '【B 改动】');
await page.locator('[data-path="a.md"]').click();
await page.waitForTimeout(700);
await dialog().locator('button', { hasText: '保存并继续' }).click();
await page.waitForTimeout(1600);
const diskB = readFileSync(path.join(vault, 'b.md'), 'utf8');
check('切换时保存的是离开的那篇', diskB.includes('B 改动'), JSON.stringify(diskB.slice(-25)));

// ---- 5. 无改动时不该弹框 ----
// 前面「保存并继续」是异步的（保存 → 再切换），要等到弹框真的消失，
// 否则 backdrop 会挡住后续点击。这里不用固定等待，直接等条件。
await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), undefined, {
  timeout: 10000,
});
const stateNow = await page.evaluate(() => ({
  active: document.querySelector('.tab.active .label')?.textContent,
  dirty: !!document.querySelector('.tab .dirty'),
}));
console.log(`   第 5 步开始时的状态: ${JSON.stringify(stateNow)}`);

await page.locator('[data-path="b.md"]').click();
await page.waitForTimeout(900);
check('切到无改动笔记时不弹框', (await dialog().count()) === 0);

await page.locator('.tab', { hasText: 'a' }).first().click();
await page.waitForTimeout(900);
check('切回时也不弹框', (await dialog().count()) === 0);

// ---- 6. 冲突提示应是中文 ----
await page.locator('[data-path="a.md"]').click();
await page.waitForSelector('.tiptap-content', { timeout: 15000 });
await page.waitForTimeout(800);
writeFileSync(path.join(vault, 'a.md'), '# A\n\n外部改成了这样\n');
await page.locator('.tiptap-content p').last().click();
await page.keyboard.press('End');
await page.keyboard.type('应用内追加');
await page.waitForTimeout(500);
await page.keyboard.press('Meta+s');
await page.waitForTimeout(1500);
const bar = await page.locator('.statusbar').innerText();
check('冲突提示是中文', bar.includes('已被其它程序修改'), bar.replace(/\n/g, ' | '));
check(
  '冲突时不静默覆盖',
  readFileSync(path.join(vault, 'a.md'), 'utf8').includes('外部改成了这样'),
);

await page.screenshot({ path: '/tmp/ui07-conflict.png' });
await app.close();
rmSync(work, { recursive: true, force: true });
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ UI-07 未保存拦截与冲突提示通过');
