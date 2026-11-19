/**
 * AI-09 验收：AI 服务设置。
 *
 * 最重要的一条不是「能保存」，而是**密钥绝不回读**。
 * 所以断言里有一条专门检查 `getSettings` 的整个返回体里
 * 不含密钥字符串的任何片段——这是安全边界，不是功能细节。
 *
 * 另外要验证：保存后 `ai.status.configured` 变 true，
 * 「问笔记」才会从 search 档切到 answer 档（但这里没真 Key，所以只用
 * 假密钥验证配置链路，不发起网络请求）。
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

const work = mkdtempSync(path.join(os.tmpdir(), 'zzai09-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# 笔记\n\n内容。\n');

/** 一个**明显假的**密钥，用来验证它会不会被回读或落盘成明文。 */
const FAKE_KEY = 'sk-test-should-never-leak-9f3a7b';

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
await page.waitForTimeout(3000);

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

// ---- 1. 打开设置 → AI 服务 ----
await page.keyboard.press('Meta+,');
await page.waitForTimeout(1200);
await page.locator('.nav-item', { hasText: 'AI 服务' }).click();
await page.waitForTimeout(800);

const aiHeading = page.getByRole('heading', { name: 'AI 服务', level: 1, exact: true });
check('设置页有 AI 服务区块', (await aiHeading.count()) === 1);

const emptyText = await page
  .locator('.ai-settings .empty')
  .innerText()
  .catch(() => '');
check('未配置时显示空态', emptyText.includes('还没有配置'), emptyText);

// ---- 2. 保存一个 provider（走真实 IPC）----
const saved = await page.evaluate(async (key) => {
  const res = await window.zz.ai.saveProvider({
    provider: {
      id: 'default',
      label: 'DeepSeek',
      endpoint: 'https://api.deepseek.com/v1/chat/completions',
      model: 'deepseek-chat',
      stream: true,
      timeout: 120,
    },
    key,
    // E2E 里系统安全存储可能不可用（headless），显式走内存模式。
    sessionOnly: true,
  });
  return res;
}, FAKE_KEY);
check('保存 provider 成功', saved.ok === true, JSON.stringify(saved).slice(0, 120));

// ---- 3. 关键：getSettings 里绝不能有密钥 ----
const raw = await page.evaluate(async () => JSON.stringify(await window.zz.ai.getSettings({})));
check(
  'getSettings 不含密钥明文',
  !raw.includes('sk-test'),
  raw.includes('sk-test') ? '❌ 泄露了' : '未泄露',
);
check('getSettings 的 provider 有 hasKey', raw.includes('"hasKey":true'), raw.slice(0, 200));
// 连加密后的 base64 都不该出现（契约里就没有这个字段）
const parsed = JSON.parse(raw);
const fields = Object.keys(parsed.data.providers[0] ?? {}).sort();
console.log(`   provider 字段: ${fields.join(', ')}`);
check(
  'provider 字段里没有密钥类字段',
  !fields.some((f) => /key/i.test(f) && f !== 'hasKey'),
  fields.join(', '),
);

// ---- 4. ai.status 变成 configured ----
const status = await page.evaluate(async () => (await window.zz.ai.status({})).data);
check('ai.status 报告已配置', status.configured === true, JSON.stringify(status));

// ---- 5. 界面上能看到这个服务，且不显示密钥 ----
// 导航标签是「账号」不是「账户」（见 i18n settingsAccount）。
await page.locator('.nav-item', { hasText: '账号' }).click();
await page.waitForTimeout(400);
await page.locator('.nav-item', { hasText: 'AI 服务' }).click();
await page.waitForTimeout(900);
const itemLabel = await page
  .locator('.ai-settings .item-label')
  .innerText()
  .catch(() => '');
check('列表里显示已配置的服务', itemLabel.includes('DeepSeek'), itemLabel);
const keyState = await page
  .locator('.ai-settings .item-key')
  .innerText()
  .catch(() => '');
check('显示「密钥已保存」而不是密钥本身', keyState.includes('已保存'), keyState);
const pageText = await page.locator('.ai-settings').innerText();
check('整个设置区块不含密钥明文', !pageText.includes('sk-test'));

// ---- 6. 问笔记的标题应变成「问笔记」（配了 AI）----
await page.locator('.back').click();
await page.waitForTimeout(600);
await page.keyboard.press('Meta+j');
await page.waitForTimeout(1200);
const askTitle = await page
  .locator('.ask-sidebar h2')
  .innerText()
  .catch(() => '');
console.log(`   问笔记标题: ${JSON.stringify(askTitle)}`);
check('配了 AI 后标题变成「问笔记」', askTitle === '问笔记', askTitle);
await page.keyboard.press('Escape');
await page.waitForTimeout(400);

// ---- 7. 落盘文件里没有明文密钥 ----
const settingsFile = path.join(userData, 'ai-settings.json');
const readSettingsFile = () => {
  try {
    return readFileSync(settingsFile, 'utf8');
  } catch {
    return '(文件不存在)';
  }
};
const disk = readSettingsFile();
check('配置落盘了', disk !== '(文件不存在)', settingsFile);
check('落盘文件不含明文密钥', !disk.includes('sk-test'), disk.slice(0, 160));

// ---- 8. 删除 provider ----
const removed = await page.evaluate(async () => {
  const res = await window.zz.ai.removeProvider({ id: 'default' });
  const after = await window.zz.ai.status({});
  return { res, configured: after.data?.configured };
});
check('删除 provider 成功', removed.res.ok === true);
check('删除后默认回到内置 AI', removed.configured === true, String(removed.configured));

await app.close();
rmSync(work, { recursive: true, force: true });
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-09 AI 设置通过');
