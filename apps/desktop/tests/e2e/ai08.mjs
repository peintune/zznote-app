/* eslint-disable no-undef -- page.evaluate executes in the renderer */
/**
 * AI-08 验收：问笔记面板。
 *
 * 重点验证的**不是**「AI 答得好不好」（那需要真实 Key，无法在 CI 里测），
 * 而是三件工程上必须成立的事：
 *
 * 1. 默认内置 AI 未登录引导注册；显式本地检索仍可用；
 * 2. 自备模型配置后问答与出处仍可用；
 * 3. **引用能点**：`[n]` 跳到对应笔记。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';
import { chatFixture } from './chat-fixture.mjs';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zzai08-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });

writeFileSync(
  path.join(vault, '发布流程.md'),
  `# 发布流程

发布前要先跑一遍完整测试，然后打 tag。打 tag 之后 CI 会构建四个平台的安装包。
签名证书放在 GitHub Secrets 里，本地不要存。
`,
);
writeFileSync(
  path.join(vault, '签名说明.md'),
  `# 签名说明

macOS 的签名需要 Developer ID 证书，公证要用 notarytool。
签名失败的常见原因是证书过期。
`,
);
writeFileSync(path.join(vault, '无关.md'), '# 做饭\n\n今天煮了一锅汤。\n');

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
await page.waitForTimeout(4000);

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

// ---- 1. Cmd+J 打开面板 ----
await page.locator('[data-path="发布流程.md"]').click();
await page.waitForSelector('.tiptap-content', { timeout: 15000 });
await page.waitForTimeout(800);
await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
await page.waitForTimeout(1200);

const dialog = page.locator('.ask-sidebar');
check('Cmd+J 打开问笔记面板', (await dialog.count()) === 1);

// ---- 2. 默认内置 AI 登录门槛；本地搜索独立可用 ----
await page.locator('.ai-account-dialog').waitFor();
check('打开默认问答引导邮箱登录', await page.locator('#account-email').isVisible());
await page.getByRole('button', { name: '关闭账号与积分', exact: true }).click();
const local = await page.evaluate(() =>
  window.zz.ai.ask({ question: '签名证书放在哪里', forceSearch: true }),
);
check(
  '显式本地检索无需登录',
  local.ok && local.data.mode === 'search' && local.data.sources.length > 0,
);
const closeProvider = await chatFixture(page);
await page.keyboard.press('Meta+j');
await page.keyboard.press('Meta+j');
await page.waitForTimeout(500);

// ---- 3. 提问，得到检索结果 ----
await dialog.locator('.search textarea').fill('签名证书放在哪里');
await dialog.locator('.search textarea').press('Enter');
await page.waitForTimeout(3000);

const sourceCount = await dialog.locator('.source').count();
check('找到了相关段落', sourceCount > 0, `${sourceCount} 条`);

const sourceTitles = await dialog.locator('.source-title').allInnerTexts();
console.log(`   出处: ${JSON.stringify(sourceTitles)}`);
check(
  '命中签名相关的笔记',
  sourceTitles.some((t) => t.includes('签名')),
  sourceTitles.join(' | '),
);

// AI 回答的出处默认折叠，展开后应能读到原文。
await dialog.locator('.source-preview summary').first().click();
const firstText = await dialog.locator('.source-text').first().innerText();
check('段落有原文内容', firstText.length > 10, `${firstText.length} 字`);

// ---- 4. 检索过程可展开 ----
const trace = await dialog.locator('.trace').count();
check('有可展开的检索过程', trace === 1);

// ---- 5. 点出处跳到那篇笔记 ----
await dialog.locator('.source-head').first().click();
await page.waitForTimeout(1800);
const activeTab = await page.locator('.tabbar .tab.active').innerText();
check('点出处跳到了对应笔记', activeTab.includes('签名') || activeTab.includes('发布'), activeTab);

check('跳转后问答栏保持打开', await dialog.isVisible());

// ---- 6. Esc 关闭 ----
await page.keyboard.press('Meta+j');
await page.waitForTimeout(900);
check('Cmd+J 能关闭问答栏', !(await dialog.isVisible()));
await page.keyboard.press('Meta+j');
await page.waitForTimeout(600);
check('再次 Cmd+J 能打开', await dialog.isVisible());
await dialog.locator('.search textarea').focus();
await page.keyboard.press('Escape');
await page.waitForTimeout(600);
check('Esc 关闭面板', !(await dialog.isVisible()));

// ---- 7. 空问题不提交 ----
await page.keyboard.press('Meta+j');
await page.waitForTimeout(900);
const submitDisabled = await page
  .locator('.ask-sidebar .search button[type="submit"]')
  .isDisabled();
check('空问题时不提交', submitDisabled);

await page.screenshot({ path: '/tmp/ai08-ask.png' });
await page.locator('.ask-sidebar').screenshot({ path: '/tmp/ai08-panel.png' });

await closeProvider();
await app.close();
rmSync(work, { recursive: true, force: true });
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-08 问笔记通过');
