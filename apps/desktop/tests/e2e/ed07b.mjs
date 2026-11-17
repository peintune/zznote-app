/**
 * ED-07 验收（续）：脚注的修改，表格的增删行列。
 *
 * 用户反馈「表格无法新增行和列」「脚注无法修改」后补的。拆成独立文件是因为
 * `ed07.mjs` 已接近 400 行上限；两个文件各自启动一个 Electron，互不污染。
 *
 * 为什么不是「点了没反应」这么简单：
 * - 脚注的引用（上标）是原子节点，定义左边的 `[1]` 标签是不可编辑的，点上去光标不动；
 * - 表格只有 Tab 自带的「末格自动加行」，没有加列、上方插入、删除的入口。
 */
/* eslint-disable no-undef -- page.evaluate 的闭包在浏览器上下文执行 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp, seedNote } from './harness.mjs';

const NOTES = {
  'l-fn-edit': '前言[^1]\n\n[^1]: 旧脚注内容\n\n尾段\n',
  'm-fn-new': '开头一段\n\n第二段\n',
  'n-fn-del': '前言[^1]\n\n[^1]: 内容\n\n尾段\n',
  'o-table-edit': '前言\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n尾段\n',
};

let passed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
  else passed += 1;
};

const { page, vault, close } = await launchApp({
  prefix: 'zzed07b-',
  seed: (v) => {
    for (const [name, md] of Object.entries(NOTES)) seedNote(v, `${name}.md`, md);
  },
});

try {
  await page.waitForSelector('.sidebar .row', { timeout: 20000 });
  await page.waitForTimeout(1200);

  const open = async (name) => {
    await page.locator('.sidebar .row', { hasText: name }).first().click();
    await page.waitForSelector('.tiptap-content', { timeout: 8000 });
    await page.waitForTimeout(700);
  };
  const disk = (name) => readFileSync(path.join(vault, `${name}.md`), 'utf8');
  const save = async () => {
    await page.keyboard.press('Meta+s');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(900);
  };
  /** 通过编辑器实例设置选区，再用真实键盘输入（macOS 的 End 键只滚动页面，不移动光标）。 */
  const placeCursor = (where) =>
    page.evaluate((target) => {
      const ed = document.querySelector('.tiptap-content').editor;
      if (target === 'end') ed.chain().focus('end').run();
      else ed.chain().focus().setTextSelection(target).run();
    }, where);

  // 10. 脚注能改：点引用 / 点标签进入正文；新建后光标直接在定义里；Backspace 不会把定义并进上一段
  await open('l-fn-edit');
  await page.waitForSelector('sup[data-type="footnote-ref"]');
  const refBox = await page.locator('sup[data-type="footnote-ref"]').first().boundingBox();
  await page.mouse.click(refBox.x + refBox.width / 2, refBox.y + refBox.height / 2);
  await page.waitForTimeout(200);
  await page.keyboard.type('·改');
  await save();
  const fnEdit = disk('l-fn-edit');
  check(
    '点引用后光标进入脚注正文，能直接修改',
    fnEdit.includes('[^1]: 旧脚注内容·改'),
    JSON.stringify(fnEdit),
  );

  const labelBox = await page.locator('.zz-footnote-label').first().boundingBox();
  await page.mouse.click(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2);
  await page.keyboard.type('!');
  await save();
  check(
    '点定义左边的 [1] 标签同样进入正文',
    disk('l-fn-edit').includes('·改!'),
    JSON.stringify(disk('l-fn-edit')),
  );

  // 在定义第一段开头按 Backspace：内容不能混进上一段
  await page.evaluate(() => {
    const ed = document.querySelector('.tiptap-content').editor;
    let pos = -1;
    ed.state.doc.descendants((n, p) => {
      if (n.type.name === 'footnoteDef') pos = p + 2;
    });
    ed.chain().focus().setTextSelection(pos).run();
  });
  await page.keyboard.press('Backspace');
  await save();
  const afterBs = disk('l-fn-edit');
  check(
    '定义开头按 Backspace：内容没有并进上一段，引用仍在',
    afterBs.includes('前言[^1]') &&
      afterBs.includes('[^1]: 旧脚注内容·改!') &&
      !afterBs.includes('尾段旧脚注'),
    JSON.stringify(afterBs),
  );

  await open('m-fn-new');
  await placeCursor(5);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/footnote');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.keyboard.type('新脚注的内容');
  await save();
  const fnNew = disk('m-fn-new');
  check(
    '/footnote 后光标直接在定义里，接着打字就是脚注内容',
    /\[\^1\]: 新脚注的内容/.test(fnNew),
    JSON.stringify(fnNew),
  );
  check(
    '引用留在正文、定义在文末，正文没有被打乱',
    fnNew.startsWith('开头一段\n\n[^1]') && fnNew.includes('第二段'),
    JSON.stringify(fnNew),
  );

  await open('n-fn-del');
  const delBody = await page.locator('.zz-footnote-body').first().boundingBox();
  await page.mouse.click(delBody.x + delBody.width - 4, delBody.y + delBody.height / 2);
  // 点击与按键之间留一点间隔：Playwright 的按键紧贴点击发出，比真人快得多，
  // 编辑器还没处理完点击，Backspace 会落在旧选区上。
  await page.waitForTimeout(200);
  // 「内容」两个字：退格两次清空；再退一次（空定义开头）连同引用一起删。
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  check(
    '清空内容后定义还在（只删字，不删脚注）',
    (await page.locator('[data-type="footnote-def"]').count()) === 1,
  );
  await page.keyboard.press('Backspace');
  await save();
  const fnDel = disk('n-fn-del');
  check(
    '空定义再按 Backspace，定义与引用一起删除',
    !fnDel.includes('[^1]') && fnDel.includes('前言') && fnDel.includes('尾段'),
    JSON.stringify(fnDel),
  );

  // 11. 表格：工具条增删行列
  await open('o-table-edit');
  const rowsOf = () => page.locator('.tiptap-content tr').count();
  const colsOf = () => page.locator('.tiptap-content tr').first().locator('th,td').count();
  check('光标不在表格里时没有工具条', (await page.locator('.table-toolbar').count()) === 0);
  const firstCell = await page.locator('.tiptap-content td').first().boundingBox();
  await page.mouse.click(firstCell.x + 10, firstCell.y + 10);
  await page.waitForSelector('.table-toolbar', { timeout: 3000 });
  check('光标进入表格后出现工具条', true);
  const click = async (title) => {
    const btn = page.locator(`.table-toolbar button[title="${title}"]`);
    const box = await btn.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(250);
  };
  await click('在下方插入行');
  check('在下方插入行', (await rowsOf()) === 3, `rows=${await rowsOf()}`);
  await click('在上方插入行');
  check('在上方插入行', (await rowsOf()) === 4, `rows=${await rowsOf()}`);
  await click('在右侧插入列');
  check('在右侧插入列', (await colsOf()) === 3, `cols=${await colsOf()}`);
  await click('在左侧插入列');
  check('在左侧插入列', (await colsOf()) === 4, `cols=${await colsOf()}`);
  check(
    '点工具条后光标仍在表格里（工具条没有消失）',
    (await page.locator('.table-toolbar').count()) === 1,
  );
  await save();
  const tbl2 = disk('o-table-edit');
  const tblLines = tbl2.split('\n').filter((l) => l.startsWith('|'));
  // 5 行 = 表头 + 分隔行 + 3 个数据行（原 1 行，上下各加 1 行）；4 列 = 原 2 列，左右各加 1 列。
  const isSeparator = (l) => /^\|(\s*:?-+:?\s*\|)+$/.test(l);
  check(
    '保存后是合法的 GFM 表格：表头 + 分隔行 + 3 数据行，每行 4 列',
    tblLines.length === 5 &&
      tblLines.every((l) => l.split('|').length === 6) &&
      isSeparator(tblLines[1]) &&
      !tblLines.some((l, i) => i !== 1 && isSeparator(l)),
    JSON.stringify(tbl2),
  );
  check(
    '原有内容（a、b、1、2）保住',
    ['a', 'b', '1', '2'].every((c) => tbl2.includes(`| ${c} `) || tbl2.includes(`| ${c}\n`)),
    JSON.stringify(tbl2),
  );
  // 再删：当前格所在的行和列
  await click('删除当前列');
  check('删除当前列', (await colsOf()) === 3, `cols=${await colsOf()}`);
  await click('删除当前行');
  check('删除当前行', (await rowsOf()) === 3, `rows=${await rowsOf()}`);
  check('表格之外的内容没被改动', tbl2.startsWith('前言\n\n|') && tbl2.endsWith('\n\n尾段\n'));
  // 删除整张表后不留下残片
  await click('删除表格');
  check('删除表格', (await page.locator('.tiptap-content table').count()) === 0);
  check('删除表格后工具条消失', (await page.locator('.table-toolbar').count()) === 0);

  console.log(`\n${passed} 项通过${process.exitCode ? '，有失败项' : ''}`);
} finally {
  await close();
}
