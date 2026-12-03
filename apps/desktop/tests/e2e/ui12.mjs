/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';

const { page, vault, close } = await launchApp({
  prefix: 'zzui12-',
  seed(root) {
    for (const name of ['a', 'b', 'c', 'd']) {
      seedNote(root, `${name}.md`, `# 正文 ${name}\n`);
    }
    for (let i = 0; i < 40; i += 1) {
      seedNote(root, `项目/资料/备忘 ${i}.md`, '# 备忘\n');
    }
    seedNote(root, '项目/资料/最后一篇「每周」.md', '# 每周回顾\n');
  },
});

const tab = (file) => page.locator(`.tab .activate[title="${file}"]`);
const row = (file) => page.locator(`[role="treeitem"][data-path="${file}"]`);
const dialog = page.locator('.dialog').filter({ hasText: '有未保存的改动' });
const source = page.locator('textarea.source');

async function open(file) {
  await row(file).click();
  await tab(file).waitFor();
}

async function choose(file, label) {
  await tab(file).click({ button: 'right' });
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}

async function expectTabs(names) {
  const visible = await page.locator('.tab .label').allTextContents();
  assert.deepEqual(visible, names);
}

async function bounds(locator) {
  const box = await locator.boundingBox();
  assert.ok(box);
  return { x: box.x, width: box.width };
}

async function assertAligned(locator, expected) {
  const actual = await bounds(locator);
  assert.ok(
    Math.abs(actual.x - expected.x) < 0.1 && Math.abs(actual.width - expected.width) < 0.1,
    JSON.stringify({ actual, expected }),
  );
}

try {
  await row('a.md').waitFor();
  assert.deepEqual(
    await page.evaluate(() => [
      document.documentElement.dataset.colorTheme,
      document.documentElement.dataset.theme,
    ]),
    ['graphite', 'dark'],
  );
  const settings = page.locator('.settings-button');
  assert.equal((await settings.innerText()).trim(), '');
  assert.equal(await settings.getAttribute('title'), '设置');
  assert.equal(await settings.locator('svg').count(), 1);
  await settings.click();
  await page.getByRole('button', { name: '石墨琥珀', exact: false }).waitFor();
  await page.reload();
  await row('a.md').waitFor();

  await page.getByRole('button', { name: '新建笔记', exact: true }).click();
  const newNote = '未命名.md';
  await tab(newNote).waitFor();
  const editor = page.locator('.tiptap-content');
  await editor.waitFor();
  assert.equal((await editor.innerText()).trim(), '');
  assert.equal(readFileSync(path.join(vault, newNote), 'utf8'), '');
  assert.ok(!(await page.locator('.statusbar').innerText()).includes(newNote));
  await page.locator('.tab .close').click();

  for (const name of ['a', 'b', 'c', 'd']) await open(`${name}.md`);
  await choose('b.md', '关闭左侧标签页');
  await expectTabs(['b', 'c', 'd']);
  await choose('c.md', '关闭右侧标签页');
  await expectTabs(['b', 'c']);
  assert.equal(await page.locator('.tab.active .label').innerText(), 'c');
  assert.match(await editor.innerText(), /正文 c/);
  assert.ok(!(await page.locator('.statusbar').innerText()).includes('c.md'));
  await tab('b.md').click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: '关闭左侧标签页' }).isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });

  const paper = await bounds(editor);
  const status = await bounds(page.locator('.statusbar'));
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await assertAligned(page.locator('.statusbar'), status);
  await assertAligned(source, paper);
  await page.locator('.statusbar').getByTitle('查找', { exact: true }).click();
  await page.locator('.find').waitFor();
  await assertAligned(source, paper);
  await page.locator('.find').press('Escape');
  await source.fill('# 未保存的改动\n');
  await page.locator('.tab.active .dirty').waitFor();
  await page.getByRole('button', { name: '新建笔记', exact: true }).click();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(existsSync(path.join(vault, '未命名 2.md')), false);
  await choose('b.md', '关闭其他标签页');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expectTabs(['b', 'c']);
  assert.equal(await source.inputValue(), '# 未保存的改动\n');

  writeFileSync(path.join(vault, 'c.md'), '# 外部修改\n');
  await choose('b.md', '关闭其他标签页');
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await dialog.getByText('保存失败，仍有未保存的改动').waitFor();
  await expectTabs(['b', 'c']);
  assert.equal(readFileSync(path.join(vault, 'c.md'), 'utf8'), '# 外部修改\n');
  await dialog.getByRole('button', { name: '不保存', exact: true }).click();
  await expectTabs(['b']);

  await open('d.md');
  await page.waitForFunction(() =>
    document.querySelector('textarea.source')?.value.includes('正文 d'),
  );
  await source.fill('# 批量关闭前保存\n');
  await page.locator('.tab.active .dirty').waitFor();
  await choose('b.md', '关闭其他标签页');
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(readFileSync(path.join(vault, 'd.md'), 'utf8'), '# 批量关闭前保存\n');
  await expectTabs(['b']);

  const nested = '项目/资料/最后一篇「每周」.md';
  await row('项目').click();
  await row('项目/资料').click();
  await open(nested);
  await row('项目').click();
  await page.getByTitle('筛选文件', { exact: true }).click();
  await page.getByRole('textbox', { name: '筛选文件', exact: true }).fill('找不到的条目');
  const locate = page.getByRole('button', { name: '在文件树中定位当前文件', exact: true });
  await locate.click();
  assert.equal(await row(nested).getAttribute('aria-current'), 'true');
  assert.equal(await row(nested).evaluate((element) => document.activeElement === element), true);
  assert.ok(
    await row(nested).evaluate((element) => {
      const viewport = element.closest('.body').getBoundingClientRect();
      const rowBounds = element.getBoundingClientRect();
      return rowBounds.top >= viewport.top && rowBounds.bottom <= viewport.bottom;
    }),
  );
  await page.locator('.sidebar').getByTitle('收起侧栏', { exact: true }).click();
  await row(nested).waitFor({ state: 'hidden' });
  await locate.click();
  await row(nested).waitFor({ state: 'visible' });
  console.log('[e2e] ✅ UI-12 设置图标、空白新笔记、石墨深色、批量关标签和文件树定位');
} finally {
  await close();
}
