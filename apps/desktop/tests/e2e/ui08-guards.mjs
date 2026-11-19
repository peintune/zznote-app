/* eslint-disable no-undef -- browser context */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';
const { page, vault, close } = await launchApp({
  prefix: 'zzui08-guards-',
  seed(root) {
    seedNote(root, '当前笔记.md', '# 当前笔记\n\n原始正文。');
    seedNote(root, '另一篇.md', '# 另一篇\n\n另一篇正文。');
    seedNote(root, 'sample.ts', '// comment\nconst value = 1;\n');
  },
});
try {
  await page.waitForSelector('.sidebar .row');
  if (!process.argv.includes('--scope-only') && !process.argv.includes('--selection-only')) {
    const filter = page.getByRole('button', { name: '筛选文件', exact: true });
    await filter.click();
    const filterInput = page.getByRole('textbox', { name: '筛选文件' });
    await filterInput.fill('另一篇');
    await page.locator('.filter-item').filter({ hasText: '另一篇.md' }).waitFor();
    await filterInput.press('Escape');
    assert.equal(await filter.getAttribute('aria-expanded'), 'false');
    assert.equal(await filter.evaluate((element) => element === document.activeElement), true);
    await page.locator('[data-path="另一篇.md"]').click();
    await page.locator('[data-path="当前笔记.md"]').click();
    const editor = page.locator('.tiptap-content');
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type('【未保存】');
    await page.locator('.tab.active .dirty').waitFor();
    await page
      .locator('.sidebar footer')
      .getByRole('button', { name: '设置', exact: true })
      .click();
    assert.equal(await page.locator('.settings .nav-item').count(), 5);
    await page.getByRole('button', { name: '返回', exact: true }).click();
    assert.ok((await editor.innerText()).includes('【未保存】'), '打开设置后应保留编辑草稿');

    await page.locator('.tab .activate[title="另一篇.md"]').click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    assert.ok((await editor.innerText()).includes('【未保存】'), '取消标签切换后应保留编辑草稿');

    const search = async () => {
      await page.locator('.sidebar-search').click();
      const input = page.locator('.backdrop .input');
      await input.fill('另一篇');
      await page.waitForFunction(
        () =>
          document.querySelectorAll('.backdrop .item').length === 1 &&
          document.querySelector('.backdrop .item-path')?.textContent.trim() === '另一篇.md',
      );
      await input.press('Enter');
    };
    await search();
    await page.waitForTimeout(400);
    assert.equal(await page.getByRole('dialog').count(), 1, '搜索切换必须经过未保存拦截');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    assert.ok((await editor.innerText()).includes('【未保存】'));
    await search();
    await page.getByRole('button', { name: '不保存', exact: true }).click();
    await page.locator('.tab.active', { hasText: '另一篇' }).waitFor();
    assert.equal(readFileSync(path.join(vault, '当前笔记.md'), 'utf8').includes('未保存'), false);
  }
  if (process.argv.includes('--scope-only'))
    await page.locator('[data-path="当前笔记.md"]').click();
  if (!process.argv.includes('--selection-only')) {
    await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
    await page.getByRole('button', { name: '关闭账号与积分', exact: true }).click();
    const aside = page.locator('.ask-sidebar');
    await aside.locator('.scope-trigger').click();
    await aside.locator('.scope-bar').waitFor();
    await aside.locator('.scope-bar .choice', { hasText: '只问这一篇' }).click();
    await aside.locator('.scope-trigger').click();
    assert.equal(await aside.locator('input[name="ask-scope"][value="file"]').isChecked(), true);
    await aside.locator('.code-toggle input').check();
    assert.equal(await aside.locator('.code-toggle input').isChecked(), true);
    await aside.locator('.search textarea').focus();
    assert.equal(await aside.locator('.scope-bar').count(), 0, '焦点离开范围控件时应收起菜单');
  }
  if (!process.argv.includes('--scope-only')) {
    await page.locator('[data-path="sample.ts"]').click();
    await page.locator('.text-viewer textarea').waitFor();
    const alpha = await page.locator('.text-viewer textarea').evaluate((el) => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.fillStyle = getComputedStyle(el, '::selection').backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
    assert.ok(alpha > 0 && alpha < 255, `透明源码层选区不能盖住镜像文字，实际 alpha=${alpha}`);
  }
  console.log('[e2e] ✅ UI-08 文件筛选、设置与标签草稿保护、搜索、范围焦点和源码选区通过');
} finally {
  await close();
}
