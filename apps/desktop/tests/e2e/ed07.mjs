/**
 * ED-07 验收：公式 / 脚注 / 折叠块 / 表格 / 任务列表 / 图片缩放，在真实 Electron 里。
 *
 * 起因：用户反馈「内容里 markdown 插入的所有元素都不行：行内公式/公式/脚注/折叠等，图片不能缩放」。
 * 复现时发现比「显示不出来」更严重——含表格或任务列表的笔记会让编辑器整篇空白，
 * 再敲一个字保存就把原文覆盖了。所以这里同时守「能显示」和「落盘不丢内容」。
 */
/* eslint-disable no-undef -- page.evaluate 的闭包在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

import { launchApp, seedNote } from './harness.mjs';

/** 生成指定尺寸的纯色 PNG：1×1 的图会被缩放下限（48px）夹住，测不出拖动效果。 */
function makePng(width, height) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x40)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const png = makePng(240, 120);

const NOTES = {
  'a-math': '前言\n\n行内公式 $E=mc^2$ 结尾，价格 $5。\n\n$$\n\\sum_{i=1}^n i\n$$\n\n尾段\n',
  'b-footnote': '前言[^1]\n\n[^1]: 脚注内容\n\n尾段\n',
  'c-fold': '前言\n\n> [!warning]+ 小心\n> 折叠内容\n\n尾段\n',
  'd-table': '前言\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n尾段\n',
  'e-task': '前言\n\n- [ ] 待办\n- [x] 完成\n\n尾段\n',
  'f-image': '前言\n\n![图](附件/red.png)\n\n尾段\n',
  'g-blank': '前言\n\n尾段\n',
  'h-table': '前言\n',
  'i-todo': '前言\n',
  'j-footnote': '前言\n',
  'k-details': '前言\n',
};

let passed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
  else passed += 1;
};

const { page, vault, close } = await launchApp({
  prefix: 'zzed07-',
  seed: (v) => {
    for (const [name, md] of Object.entries(NOTES)) seedNote(v, `${name}.md`, md);
    seedNote(v, '附件/red.png', '');
    writeFileSync(path.join(v, '附件/red.png'), png);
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
  const count = (selector) =>
    page.evaluate((s) => document.querySelectorAll(`.tiptap-content ${s}`).length, selector);
  const bodyText = () => page.evaluate(() => document.querySelector('.tiptap-content').textContent);
  const save = async () => {
    await page.keyboard.press('Meta+s');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(900);
  };
  /**
   * 把光标放到指定位置。macOS 上 `End` 只滚动页面、不移动光标，用键盘定位在不同平台上表现不同，
   * 所以直接通过编辑器实例设置选区，再用真实键盘输入内容。
   */
  const placeCursor = (where) =>
    page.evaluate((target) => {
      const ed = document.querySelector('.tiptap-content').editor;
      if (target === 'end') ed.chain().focus('end').run();
      else ed.chain().focus().setTextSelection(target).run();
    }, where);
  const typeAtEnd = async (text) => {
    await placeCursor('end');
    await page.keyboard.type(text);
  };

  // 1. 行内公式 + 块级公式渲染，价格里的单个 `$` 不被当成公式
  await open('a-math');
  check('行内公式渲染成 KaTeX', (await count('[data-type="inline-math"] .katex')) === 1);
  check('块级公式渲染成 KaTeX', (await count('[data-type="block-math"] .katex')) === 1);
  check('「价格 $5」原样显示，没被吞成公式', (await bodyText()).includes('价格 $5'));

  // 2. 点公式弹出编辑面板，改完保存
  // 用真实鼠标坐标点：Playwright 对行内元素取的点击点会落在行框空白处，被外层 <p> 接走，
  // 那不是用户的操作方式。
  const formulaBox = await page
    .locator('[data-type="inline-math"] .katex-base')
    .first()
    .boundingBox();
  await page.mouse.click(formulaBox.x + formulaBox.width / 2, formulaBox.y + formulaBox.height / 2);
  await page.waitForSelector('.math-editor', { timeout: 3000 });
  check('点击公式弹出编辑面板', true);
  const preview = await page.locator('.math-editor .preview .katex').count();
  check('面板里有实时预览', preview === 1);
  await page.locator('.math-editor textarea').fill('a^2+b^2=c^2');
  await page.locator('.math-editor textarea').press('Enter');
  await page.waitForTimeout(400);
  check(
    '确认后公式更新',
    (await page.locator('[data-type="inline-math"]').first().getAttribute('data-latex')) ===
      'a^2+b^2=c^2',
  );
  await save();
  const mathDisk = disk('a-math');
  check(
    '保存后磁盘是 `$a^2+b^2=c^2$`',
    mathDisk.includes('$a^2+b^2=c^2$'),
    JSON.stringify(mathDisk),
  );
  check(
    '块级公式与「价格 $5」在磁盘上原样保留',
    mathDisk.includes('$$\n\\sum_{i=1}^n i\n$$') &&
      mathDisk.includes('价格 $5。') &&
      !mathDisk.includes('\\$'),
  );

  // 3. 脚注
  await open('b-footnote');
  check('脚注引用显示成上标', (await count('sup[data-type="footnote-ref"]')) === 1);
  check('脚注定义显示出来', (await count('[data-type="footnote-def"]')) === 1);
  await typeAtEnd('追加');
  await save();
  const fn = disk('b-footnote');
  check(
    '保存后脚注语法未被转义',
    fn.includes('前言[^1]') && fn.includes('[^1]: 脚注内容') && !fn.includes('\\['),
    JSON.stringify(fn),
  );

  // 4. 折叠块：点开看一眼不算修改；类型和折叠符不丢
  await open('c-fold');
  check('折叠提示渲染成折叠块', (await count('[data-type="details"]')) === 1);
  await page.locator('[data-type="details"] > button').first().click();
  await page.waitForTimeout(300);
  const unsaved = await page.locator('.editor').first().innerText();
  check(
    '只展开/收起，笔记不变成「未保存」',
    !unsaved.includes('未保存'),
    unsaved.split('\n').slice(0, 3).join('|'),
  );
  await typeAtEnd('尾');
  await save();
  const fold = disk('c-fold');
  check(
    '保存后仍是 `> [!warning]+ 小心`（类型与折叠符不丢）',
    fold.includes('> [!warning]+ 小心'),
    JSON.stringify(fold),
  );
  check('折叠块的正文保留', fold.includes('折叠内容'));

  // 5. 表格：原来整篇空白，现在能显示且保存不丢
  await open('d-table');
  check('含表格的笔记不再空白', (await bodyText()).includes('前言'));
  check('表格渲染出来', (await count('table')) === 1 && (await count('td')) === 2);
  await typeAtEnd('尾');
  await save();
  const tbl = disk('d-table');
  check(
    '保存后表格仍在',
    tbl.includes('| a') && tbl.includes('| 1') && tbl.includes('前言'),
    JSON.stringify(tbl),
  );

  // 6. 任务列表：同上
  await open('e-task');
  check('含任务列表的笔记不再空白', (await bodyText()).includes('前言'));
  check('任务列表渲染出两个复选框', (await count('input[type="checkbox"]')) === 2);
  await typeAtEnd('尾');
  await save();
  const task = disk('e-task');
  check(
    '保存后任务列表仍在',
    task.includes('- [ ] 待办') && task.includes('- [x] 完成'),
    JSON.stringify(task),
  );

  // 7. 图片：有缩放手柄；拖动后宽度写进 Markdown
  await open('f-image');
  await page.waitForSelector('.tiptap-content img:not(.ProseMirror-separator)', { timeout: 5000 });
  check('图片渲染了缩放手柄', (await count('[data-resize-handle]')) === 4);
  const img = page.locator('.tiptap-content [data-resize-wrapper]').first();
  await img.hover();
  const box = await img.boundingBox();
  const handle = page.locator('[data-resize-handle="bottom-right"]').first();
  const hbox = await handle.boundingBox();
  assert.ok(box && hbox, '拿不到图片或手柄的位置');
  const imgBefore = await page
    .locator('.tiptap-content img[src]:not(.ProseMirror-separator)')
    .first()
    .evaluate((el) => el.offsetWidth);
  await page.mouse.move(hbox.x + hbox.width / 2, hbox.y + hbox.height / 2);
  await page.mouse.down();
  await page.mouse.move(hbox.x - 95, hbox.y - 45, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const lightboxOpen = await page.locator('.lightbox').count();
  check('拖角缩放松手后不会误开灯箱', lightboxOpen === 0);
  const widthAttr = await page
    .locator('.tiptap-content img[data-width]')
    .first()
    .getAttribute('data-width');
  check(
    '缩放后宽度变小且被记下',
    Number(widthAttr) > 48 && Number(widthAttr) < imgBefore,
    `原宽 ${imgBefore} → data-width=${widthAttr}`,
  );
  check(
    '缩放后笔记标为「未保存」',
    (await page.locator('.editor').first().innerText()).includes('未保存'),
  );
  await save();
  const imgDisk = disk('f-image');
  check(
    '保存后写成 `![图](附件/red.png|宽度)`',
    /!\[图\]\(附件\/red\.png\|\d+\)/.test(imgDisk),
    JSON.stringify(imgDisk),
  );
  check('图片路径仍是相对路径，没被写成协议 URL', !imgDisk.includes('zznote-file'));

  // 8. 重新打开：宽度还在
  await open('a-math');
  await open('f-image');
  await page.waitForSelector('.tiptap-content img:not(.ProseMirror-separator)', { timeout: 5000 });
  const reopened = await page
    .locator('.tiptap-content img[data-width]')
    .first()
    .getAttribute('data-width');
  check(
    '重新打开后宽度保留',
    Number(reopened) === Number(imgDisk.match(/\|(\d+)\)/)[1]),
    `data-width=${reopened}`,
  );

  // 9. 斜杠菜单：插在文档中间的元素，落盘位置也在中间，而不是文件末尾
  await open('g-blank');
  await placeCursor(3); // 「前言」之后
  await page.keyboard.press('Enter');
  await page.keyboard.type('/mathblock');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  check('斜杠菜单插入公式块并渲染', (await count('[data-type="block-math"] .katex')) === 1);
  await save();
  const blank = disk('g-blank');
  const posMath = blank.indexOf('$$');
  check(
    '公式块落在「前言」之后、「尾段」之前',
    blank.indexOf('前言') < posMath && posMath < blank.indexOf('尾段'),
    JSON.stringify(blank),
  );

  // 每个元素各开一篇笔记：表格会把光标留在单元格里，接着在同一篇里再输入斜杠命令，
  // 文字会进到单元格，那是预期行为（格子里只放单段文字），不应算作菜单失效。
  for (const [note, cmd, selector, label, expected] of [
    ['h-table', 'table', 'table', '表格', '| '],
    ['i-todo', 'todo', 'input[type="checkbox"]', '任务列表', '- [ ]'],
    ['j-footnote', 'footnote', 'sup[data-type="footnote-ref"]', '脚注', '[^1]: '],
    ['k-details', 'details', '[data-type="details"]', '折叠块', '> [!note]-'],
  ]) {
    await open(note);
    await placeCursor('end');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/' + cmd);
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    check(`斜杠菜单插入「${label}」`, (await count(selector)) >= 1);
    // 折叠块的标题是空的，先写点字，否则空标题保存出来是 `> [!note]-`，仍然合法
    if (cmd === 'details') await page.keyboard.type('标题');
    await save();
    const out = disk(note);
    check(
      `「${label}」保存后语法正确`,
      out.includes(expected) && !out.includes('\\[') && !out.includes('/' + cmd),
      JSON.stringify(out),
    );
  }

  console.log(`\n${passed} 项通过${process.exitCode ? '，有失败项' : ''}`);
} finally {
  await close();
}
