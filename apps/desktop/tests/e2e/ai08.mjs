/**
 * AI-08 验收：问笔记面板。
 *
 * 重点验证的**不是**「AI 答得好不好」（那需要真实 Key，无法在 CI 里测），
 * 而是三件工程上必须成立的事：
 *
 * 1. **没有配 AI 也必须能用**：走 `search` 档，返回命中的段落；
 * 2. **两档不能混淆**：`search` 档不能出现「回答」字样（把检索结果
 *    说成 AI 回答是欺骗）；
 * 3. **引用能点**：`[n]` 跳到对应笔记。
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
await page.keyboard.press('Meta+j');
await page.waitForTimeout(1200);

const dialog = page.locator('.ask-sidebar');
check('Cmd+J 打开问笔记面板', (await dialog.count()) === 1);

// ---- 2. 未配置 AI 时标题明确说「查找」而不是「问笔记」----
const title = await dialog.locator('h2').innerText();
console.log(`   标题: ${JSON.stringify(title)}`);
check('未配置时标题不承诺 AI 回答', title.includes('查找'), title);

// 有提示条说明为什么只有检索
const notice = await dialog.locator('.notice').count();
check('有「未配置 AI」的说明', notice === 1);

// ---- 3. 提问，得到检索结果 ----
await dialog.locator('.search textarea').fill('签名证书放在哪里');
await dialog.locator('.search textarea').press('Enter');
await page.waitForTimeout(3000);

const modeHint = await dialog
  .locator('.mode-hint')
  .innerText()
  .catch(() => '');
console.log(`   模式提示: ${JSON.stringify(modeHint)}`);
check('明确标注「不是 AI 回答」', modeHint.includes('不是 AI 回答'), modeHint);

const sourceCount = await dialog.locator('.source').count();
check('找到了相关段落', sourceCount > 0, `${sourceCount} 条`);

const sourceTitles = await dialog.locator('.source-title').allInnerTexts();
console.log(`   出处: ${JSON.stringify(sourceTitles)}`);
check(
  '命中签名相关的笔记',
  sourceTitles.some((t) => t.includes('签名')),
  sourceTitles.join(' | '),
);

// 段落里有原文（不是空壳）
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

await app.close();
rmSync(work, { recursive: true, force: true });
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-08 问笔记通过');
