/**
 * AI-12 验收：问笔记的范围。
 *
 * 在真实 Electron 里造一个「笔记 + 代码」混合的库，验证：
 *
 * 1. **默认只在文档类里找**：问「签名证书」，代码文件里同样有这个词，但结果里没有代码；
 * 2. **勾「也搜代码和网页」后代码才出现**；
 * 3. **只问这一篇**：结果只有当前打开的那篇，即使别的笔记里也有答案；
 * 4. **当前文件夹**按目录边界：「笔记」不含「笔记本」；
 * 5. **显式本地检索路径同样受范围约束**（这条最容易漏：它走的是另一个检索器）；
 * 6. 界面上选项随当前打开的笔记变化，关掉笔记后「只问这一篇」回退为整个库。
 *
 * IPC 显式本地检索验证范围；界面使用本地假模型验证出处。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { launchApp, seedNote } from './harness.mjs';
import { chatFixture } from './chat-fixture.mjs';

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const { page, close } = await launchApp({
  prefix: 'zzai12-',
  seed(vault) {
    seedNote(vault, '笔记/发布.md', '# 发布\n\n签名证书放在 GitHub Secrets 里，本地不要存。\n');
    seedNote(vault, '笔记/备忘.md', '# 备忘\n\n签名证书的有效期是一年，到期前要续。\n');
    seedNote(vault, '笔记本/杂记.md', '# 杂记\n\n签名证书过期了要重新申请。\n');
    seedNote(vault, 'src/sign.ts', 'const 签名证书 = load("签名证书");\n// 签名证书\n');
    seedNote(vault, 'src/cert.py', 'def 签名证书():\n    return "签名证书"\n');
  },
});

const ask = (scope) =>
  page.evaluate(
    (input) => window.zz.ai.ask({ question: '签名证书放在哪里', forceSearch: true, ...input }),
    scope === undefined ? {} : { scope },
  );
const paths = (result) => (result.data?.sources ?? []).map((source) => source.path).sort();

let closeProvider;
try {
  await page.waitForSelector('.sidebar .row', { timeout: 20000 });
  await page.waitForTimeout(4000);

  // ---- 1. 默认：只看文档类 ----
  const byDefault = await ask(undefined);
  check('提问成功', byDefault.ok === true, JSON.stringify(byDefault).slice(0, 100));
  check('没配 AI，走 search 档', byDefault.data?.mode === 'search');
  console.log(`   默认结果: ${JSON.stringify(paths(byDefault))}`);
  check(
    '默认结果里没有代码文件',
    !paths(byDefault).some((p) => p.startsWith('src/')),
    paths(byDefault).join(', '),
  );
  check(
    '三篇笔记都在',
    paths(byDefault).includes('笔记/发布.md') &&
      paths(byDefault).includes('笔记/备忘.md') &&
      paths(byDefault).includes('笔记本/杂记.md'),
  );

  // ---- 2. 放开代码 ----
  const withCode = await ask({ includeCode: true });
  check(
    '勾「也搜代码」后代码文件出现',
    paths(withCode).includes('src/sign.ts') || paths(withCode).includes('src/cert.py'),
    paths(withCode).join(', '),
  );

  // ---- 3. 只问这一篇 ----
  const oneFile = await ask({ file: '笔记/备忘.md' });
  console.log(`   只问一篇: ${JSON.stringify(paths(oneFile))}`);
  check('只问这一篇：结果只有它', JSON.stringify(paths(oneFile)) === '["笔记/备忘.md"]');

  // ---- 4. 文件夹按目录边界 ----
  const folder = await ask({ folder: '笔记' });
  console.log(`   文件夹「笔记」: ${JSON.stringify(paths(folder))}`);
  check(
    '文件夹「笔记」只有笔记/下的两篇',
    JSON.stringify(paths(folder)) === JSON.stringify(['笔记/发布.md', '笔记/备忘.md'].sort()),
  );
  check('「笔记」不含「笔记本/」', !paths(folder).includes('笔记本/杂记.md'));

  const slash = await ask({ folder: '笔记/' });
  check(
    '文件夹带结尾斜杠与不带等价',
    JSON.stringify(paths(slash)) === JSON.stringify(paths(folder)),
  );

  // ---- 5. 范围内没有就是没有，不去范围外找 ----
  const none = await page.evaluate(() =>
    window.zz.ai.ask({ question: '重新申请', forceSearch: true, scope: { file: '笔记/发布.md' } }),
  );
  check(
    '「重新申请」只在别的笔记里：只问发布.md 时不返回别的笔记',
    none.ok && (none.data?.sources ?? []).length === 0,
    JSON.stringify(none.data?.sources?.map((s) => s.path)),
  );

  // ---- 6. 契约拒绝穿越 ----
  const bad = await ask({ file: '../外面.md' });
  check(
    '穿越路径被契约拒绝',
    bad.ok === false && bad.error?.code === 'ZZ_INVALID_INPUT',
    bad.error?.code,
  );

  closeProvider = await chatFixture(page);
  // ---- 7. 自配模型界面的范围选项及问答出处 ----
  await page.keyboard.press('Meta+j');
  await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
  const dialog = page.locator('.ask-sidebar');
  const labels = async () => {
    if (!(await dialog.locator('.scope-bar').count()))
      await dialog.locator('.scope-trigger').click();
    return dialog.locator('.scope-bar .choice-text').allInnerTexts();
  };

  let shown = await labels();
  check(
    '没打开笔记时只有「整个笔记库」',
    shown.length === 1 && shown[0] === '整个笔记库',
    shown.join('|'),
  );
  await dialog.locator('.ask-header button.close').click();
  await page.waitForTimeout(300);

  await page
    .locator('[data-path="笔记"]')
    .click()
    .catch(() => {});
  await page.waitForTimeout(400);
  await page.locator('[data-path="笔记/发布.md"]').click();
  await page.waitForSelector('.tiptap-content', { timeout: 15000 });
  await page.waitForTimeout(600);

  await page.keyboard.press('Meta+j');
  await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
  shown = await labels();
  console.log(`   选项: ${JSON.stringify(shown)}`);
  check('打开子目录里的笔记后有三个选项', shown.length === 3, shown.join('|'));
  check(
    '选项里写明了文件夹名与笔记名',
    shown.some((s) => s.includes('笔记')) && shown.some((s) => s.includes('发布')),
  );

  // 选「只问这一篇」，提问。
  await dialog.locator('.scope-bar .choice', { hasText: '只问这一篇' }).click();
  await dialog.locator('.search textarea').fill('签名证书放在哪里');
  await dialog.locator('.search textarea').press('Enter');
  await page.waitForSelector('.ask-sidebar .source', { timeout: 15000 });
  const titles = await dialog.locator('.source-path').allInnerTexts();
  console.log(`   界面里选「只问这一篇」: ${JSON.stringify(titles)}`);
  check(
    '界面选「只问这一篇」后结果只有这一篇',
    titles.length === 1 && titles[0] === '笔记/发布.md',
    titles.join('|'),
  );
  await page.screenshot({ path: '/tmp/ai12-file-scope.png' });

  // 勾选代码。
  await dialog.locator('.scope-trigger').click();
  await dialog.locator('.code-toggle input').check();
  await dialog.locator('.scope-bar .choice', { hasText: '整个笔记库' }).click();
  await dialog.locator('.search textarea').fill('签名证书放在哪里');
  await dialog.locator('.search textarea').press('Enter');
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.ask-sidebar .reply[data-status="done"]').length === 2 &&
      document.querySelectorAll('.ask-sidebar .reply[data-status="done"]:last-child .source')
        .length >= 4,
    null,
    { timeout: 15000 },
  );
  const withCodeUi = await dialog
    .locator('.reply[data-status="done"]')
    .last()
    .locator('.source-path')
    .allInnerTexts();
  check(
    '界面勾「也搜代码」后代码文件出现',
    withCodeUi.some((p) => p.startsWith('src/')),
    withCodeUi.join('|'),
  );
  await page.screenshot({ path: '/tmp/ai12-with-code.png' });
} finally {
  if (closeProvider) await closeProvider();
  await close();
}

console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-12 问笔记范围通过');
