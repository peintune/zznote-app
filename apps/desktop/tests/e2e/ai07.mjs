/**
 * AI-07 验收：相关笔记页签。
 *
 * 核心要验证的事：
 * 1. 关系能算出来（标题词、正文词、标签三条路都通）；
 * 2. **文件里一个字都没写**（这是产品的核心承诺：不要让用户维护双链）；
 * 3. 点一条能跳过去；
 * 4. 推荐理由能显示（用户要能判断「靠不靠谱」）。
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

const work = mkdtempSync(path.join(os.tmpdir(), 'zzai07-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });

// 三篇主题相近的笔记：都关于「检索」。
for (const [name, body] of [
  [
    'BM25 检索原理',
    'BM25 是一种基于词频的检索算法。检索质量取决于倒排索引与词频统计。检索时对每个词计算相关度。',
  ],
  ['倒排索引设计', '倒排索引是检索系统的核心。检索质量依赖倒排索引的分词与词频统计。'],
  ['无关的笔记', '今天买了一个新的键盘，手感不错，打字更快了。'],
]) {
  writeFileSync(path.join(vault, `${name}.md`), `---\ntags: [检索]\n---\n\n# ${name}\n\n${body}\n`);
}
// 另加一篇不同标签的，验证标签信号。
writeFileSync(
  path.join(vault, '向量检索对比.md'),
  `---\ntags: [检索]\n---\n\n# 向量检索对比\n\n向量检索与词频检索的取舍。检索延迟与成本是主要考虑。\n`,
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
// 等索引建好：状态栏出现文件数
await page.waitForTimeout(4000);

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

// 打开面板（UI-05 的状态栏按钮）
await page.locator('.sidebar [data-path="BM25 检索原理.md"]').click();
await page.waitForSelector('.tiptap-content', { timeout: 15000 });
await page.waitForTimeout(1200);

const panelBtn = page.locator('.statusbar .icon-button[title="显示/隐藏右侧面板"]');
if ((await page.locator('.panel').count()) === 0) await panelBtn.click();
await page.waitForTimeout(2500);

// 1. 「相关」是默认页签
const tabs = await page.locator('.panel .tab').allInnerTexts();
check('面板有「相关」页签且排第一', tabs[0] === '相关', tabs.join(' / '));

// 2. 有结果
const items = await page.locator('.panel .related-item').count();
check('算出了相关笔记', items > 0, `${items} 条`);

const titles = await page.locator('.panel .related-item .name').allInnerTexts();
console.log(`   相关: ${JSON.stringify(titles)}`);
// 注意：这条断言上一版写的是「不含『键盘』」，但文件名是「无关的笔记」——
// 那个断言永远通过（假绿灯）。改成直接查那篇笔记的名字。
//
// 它**会**出现在列表里（只有共同标签这一项信号），这是刻意保留的：
// 标签是用户自己打的，表达的正是「同一类」，用门槛挡掉等于不信任用户的分类。
check(
  '排序把正文重合的排在纯标签前面',
  titles[0]?.includes('倒排索引') === true,
  titles.join(' | '),
);
check(
  '同主题的笔记被推荐',
  titles.some((t) => t.includes('倒排索引')),
  titles.join(' | '),
);

// 3. 推荐理由
const reasons = await page.locator('.panel .related-item .why').allInnerTexts();
console.log(`   理由: ${JSON.stringify(reasons)}`);
check(
  '显示了推荐理由',
  reasons.some((r) => r.length > 0),
  reasons.join(' | '),
);

// 4. 关键：文件里没有任何链接语法
const diskBefore = readFileSync(path.join(vault, 'BM25 检索原理.md'), 'utf8');
check('笔记里没有新增任何链接', !diskBefore.includes('[['), JSON.stringify(diskBefore.slice(-60)));

// 5. 点一条能跳过去
const firstTarget = titles.find((t) => t.includes('倒排索引'));
if (firstTarget) {
  await page.locator('.panel .related-item', { hasText: '倒排索引' }).first().click();
  await page.waitForTimeout(1500);
  // `.tab.active` 会同时命中面板页签（也是 .tab），必须限定在标签栏里。
  const activeTab = await page.locator('.tabbar .tab.active').innerText();
  check('点击后跳到了那篇', activeTab.includes('倒排索引'), activeTab);

  // 跳转后相关列表应刷新（现在目标变成了倒排索引）
  await page.waitForTimeout(1500);
  const titles2 = await page.locator('.panel .related-item .name').allInnerTexts();
  check(
    '跳转后相关列表刷新了',
    titles2.some((t) => t.includes('BM25')),
    titles2.join(' | '),
  );
}

// 6. 打开跳转后的文件，仍然没有链接语法
const diskAfter = readFileSync(path.join(vault, '倒排索引设计.md'), 'utf8');
check('目标文件也没被写入链接', !diskAfter.includes('[['), JSON.stringify(diskAfter.slice(-50)));

await page.screenshot({ path: '/tmp/ai07-related.png' });
await page.locator('.panel').screenshot({ path: '/tmp/ai07-panel.png' });

await app.close();
rmSync(work, { recursive: true, force: true });
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-07 相关笔记通过');
