/**
 * UI-01 / UI-02 验收：应用外壳真实渲染与文件树操作。
 *
 * 注意：`page.waitForFunction` 的闭包在浏览器上下文执行，用到的 `document`
 * 是页面全局而非 Node 全局，因此文件顶部关闭 `no-undef`。
 *
 * 冒烟范围（只验核心，不堆用例）：
 * 1. Vue 外壳挂载成功，标题栏/侧栏/欢迎页都在；
 * 2. 打开笔记库后侧栏列出 Markdown 文件；
 * 3. 点文件 → 开标签 → 编辑区显示内容 → 改内容后状态变「未保存」。
 */

/* eslint-disable no-undef -- page.waitForFunction 的闭包在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zznote-ui-e2e-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# 我的笔记\n\n正文第一段。\n');
mkdirSync(path.join(vault, 'sub'), { recursive: true });
writeFileSync(path.join(vault, 'sub', 'nested.md'), '# 嵌套\n');

// Electron 宿主会继承 ELECTRON_RUN_AS_NODE=1，必须清掉（ADR 0003）。
const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

let app;
try {
  app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktopRoot,
    env: {
      ...childEnv,
      ZZNOTE_E2E: '1',
      ZZNOTE_USER_DATA: userData,
      ZZNOTE_VAULT_ROOT: vault,
    },
  });

  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => typeof globalThis.zz === 'object');

  // 1. 外壳挂载：`#app` 里出现标题栏与侧栏。
  await page.waitForSelector('.shell', { timeout: 15000 });
  assert.equal(await page.locator('.titlebar').count(), 1, '标题栏应存在');

  // 2. 文件树列出根目录下的 note.md 与 sub 目录。
  await page.waitForSelector('.sidebar', { timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelectorAll('.sidebar .node, .sidebar .row').length > 0,
    undefined,
    { timeout: 15000 },
  );
  const sidebarText = await page.locator('.sidebar').innerText();
  assert.ok(sidebarText.includes('note'), '侧栏应列出 note');

  // 3. 点击 note.md → 出现标签页 → 编辑区载入正文。
  await page.locator('.sidebar .row', { hasText: 'note' }).first().click();
  await page.waitForSelector('.tab.active', { timeout: 10000 });
  // ED-02 起编辑区是 Tiptap，正文在 .tiptap-content 里。
  await page.waitForSelector('.tiptap-content', { timeout: 15000 });
  const loaded = (await page.locator('.tiptap-content').innerText()).trim();
  assert.ok(loaded.includes('正文第一段'), `编辑器应载入正文，实际：${loaded.slice(0, 40)}`);

  // 4. 改内容后状态变「未保存」（Tiptap 里直接输入）。
  await page.locator('.tiptap-content').click();
  await page.keyboard.press('End');
  await page.keyboard.type('追加内容');
  await page.waitForSelector('.tab .dirty', { timeout: 5000 });
  assert.equal(await page.locator('.tab .dirty').count(), 1, '标签应显示未保存圆点');

  // 4b. ED-02：切到源码模式，能看到 Markdown 原文且包含刚输入的文字。
  await page.locator('.modes button', { hasText: '源码' }).click();
  await page.waitForSelector('.source', { timeout: 10000 });
  const sourceText = await page.locator('.source').inputValue();
  assert.ok(sourceText.includes('追加内容'), `源码应包含新内容，实际：${sourceText.slice(0, 80)}`);
  // 源码里应保留原文的 Markdown 标记（说明不是从 HTML 反推的）。
  assert.ok(sourceText.includes('# 我的笔记'), '源码应保留标题的 Markdown 标记');

  // 切回所见即所得（UI-04 起按钮文案中文化），编辑器仍在。
  await page.locator('.modes button', { hasText: '所见即所得' }).click();
  await page.waitForSelector('.tiptap-content', { timeout: 10000 });

  console.log('[e2e] ✅ UI-01 外壳挂载、文件树、标签页与编辑区冒烟通过');

  // 5. UI-02：新建笔记 → 重命名 → 删除到回收站。
  await page.locator('.sidebar .icon-button[title="新建笔记"]').first().click();
  await page.getByRole('dialog').getByRole('button', { name: '保存并继续', exact: true }).click();
  await page.waitForSelector('.rename-input', { timeout: 10000 });

  const input = page.locator('.rename-input');
  await input.fill('冒烟笔记');
  await input.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.rename-input'), undefined, {
    timeout: 10000,
  });

  // 新文件已出现在树里，标签标题同步。
  await page.waitForFunction(
    () => document.querySelector('.sidebar')?.textContent?.includes('冒烟笔记'),
    undefined,
    { timeout: 10000 },
  );
  assert.ok(existsSync(path.join(vault, '冒烟笔记.md')), '重命名后磁盘上应存在 冒烟笔记.md');

  // 右键 → 移动到回收站（不是永久删除，文案也不叫「删除」——UI-03）。
  await page.locator('.sidebar .row', { hasText: '冒烟笔记' }).first().click({ button: 'right' });
  await page.waitForSelector('.menu', { timeout: 5000 });
  await page.locator('.menu .item', { hasText: '移动到回收站' }).click();

  await page.waitForFunction(
    () => !document.querySelector('.sidebar')?.textContent?.includes('冒烟笔记'),
    undefined,
    { timeout: 10000 },
  );
  assert.equal(existsSync(path.join(vault, '冒烟笔记.md')), false, '回收站后原路径应消失');
  assert.ok(existsSync(path.join(vault, '.zznote', 'trash')), '应建立 .zznote/trash 目录');

  console.log('[e2e] ✅ UI-02 新建、重命名、删除到回收站冒烟通过');

  // 6. RET-01：等索引就绪 → Cmd+P 文件名搜索 → Cmd+Shift+F 全文搜索。
  await page.waitForFunction(
    async () => {
      const status = await globalThis.zz.index.status({});
      return status.ok && status.data.ready && status.data.files > 0;
    },
    undefined,
    { timeout: 30000 },
  );

  await page.keyboard.press('Meta+p');
  await page.waitForSelector('.palette', { timeout: 10000 });
  await page.locator('.palette .input').fill('note');
  await page.waitForFunction(
    () => document.querySelector('.palette .results')?.textContent?.includes('note'),
    undefined,
    { timeout: 10000 },
  );
  const fileHits = await page.locator('.palette .item').count();
  assert.ok(fileHits > 0, 'Cmd+P 应能按文件名搜到 note');

  // 切到全文模式，搜正文里的词。
  await page.keyboard.press('Tab');
  await page.locator('.palette .input').fill('正文');
  await page.waitForFunction(
    () => document.querySelectorAll('.palette .hit').length > 0,
    undefined,
    { timeout: 15000 },
  );
  const fullText = await page.locator('.palette .results').innerText();
  assert.ok(fullText.includes('正文'), '全文搜索应命中正文片段');

  // 回车打开第一个结果。
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.palette'), undefined, {
    timeout: 10000,
  });
  await page.waitForSelector('.tab.active', { timeout: 10000 });

  console.log('[e2e] ✅ RET-01 文件名搜索、全文搜索与回车打开冒烟通过');

  // 7. ED-04：斜杠菜单 → 插入折叠块 → 输入公式并渲染。
  // 点最后一个段落末尾再换行，得到一个新的空段落（不要用 Control+End，
  // 它会把光标送到第一块的末尾，`/` 就插进了标题里）。
  const lastParagraph = page.locator('.tiptap-content p').last();
  await lastParagraph.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);

  // 输入 `/` 触发菜单。
  await page.keyboard.type('/');
  await page.waitForSelector('.slash', { timeout: 10000 });

  // 输入 `details` 过滤，回车执行。
  await page.locator('.slash-input').fill('details');
  await page.waitForFunction(() => document.querySelectorAll('.slash-item').length > 0, undefined, {
    timeout: 5000,
  });
  await page.locator('.slash-input').press('Enter');
  await page.waitForFunction(() => !document.querySelector('.slash'), undefined, { timeout: 5000 });

  // 折叠块：Details 扩展渲染成 `div[data-type="details"]`（不是原生 <details>）。
  await page.waitForFunction(
    () => document.querySelectorAll('.tiptap-content [data-type="details"]').length > 0,
    undefined,
    { timeout: 5000 },
  );
  console.log('[e2e] ✅ ED-04 斜杠菜单与折叠块冒烟通过');

  // 8. 公式：插入块级公式后 KaTeX 应渲染出 .katex 元素。
  const lastPara2 = page.locator('.tiptap-content p, .tiptap-content p:last-of-type').last();
  await lastPara2.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await page.keyboard.type('/mathblock');
  await page.waitForSelector('.slash', { timeout: 10000 });
  await page.locator('.slash-input').press('Enter');
  await page.waitForFunction(
    () => document.querySelectorAll('.tiptap-content .katex').length > 0,
    undefined,
    { timeout: 10000 },
  );
  console.log('[e2e] ✅ ED-04 KaTeX 公式渲染冒烟通过');

  // 9. ED-03：写入附件图片 → 编辑器插入 → 落盘与相对路径正确。
  // 1x1 透明 PNG，最小的合法图片。
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const written = await page.evaluate(async (base64) => {
    return globalThis.zz.vault.writeBinary({
      relPath: '附件/2026-11/冒烟图片.png',
      base64,
    });
  }, pngBase64);
  assert.equal(written.ok, true, 'writeBinary 应成功');
  assert.ok(existsSync(path.join(vault, '附件/2026-11/冒烟图片.png')), '附件图片应真实落盘');

  // 通过 zznote-file:// 协议能渲染这张图。
  // 用 <img> 而不是 fetch：CSP 的 connect-src 只放行 'self'，fetch 跨协议会被拒，
  // 而 img-src 显式允许了 zznote-file:（这正是图片的真实加载路径）。
  const rendered = await page.evaluate(() => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ ok: true, width: img.naturalWidth });
      img.onerror = () => resolve({ ok: false, width: 0 });
      img.src = 'zznote-file://vault/附件/2026-11/冒烟图片.png';
    });
  });
  assert.equal(rendered.ok, true, 'zznote-file:// 应能加载附件图片');
  assert.equal(rendered.width, 1, '图片应为 1x1');

  console.log('[e2e] ✅ ED-03 附件写入（writeBinary）与协议读取冒烟通过');

  // 10. CORE-02：重命名时更新引用。
  // 先造两篇互相引用的笔记，再重命名被引用的那篇。
  await page.evaluate(async () => {
    await globalThis.zz.vault.writeFile({
      relPath: '被引用.md',
      content: '# 被引用\n\n## 小节\n\n正文。\n',
      force: true,
    });
    await globalThis.zz.vault.writeFile({
      relPath: '引用方.md',
      content: [
        '# 引用方',
        '',
        '- 双链 [[被引用]]',
        '- 带显示 [[被引用|别名]]',
        '- 带锚点 [[被引用#小节]]',
        '- 嵌入 ![[被引用]]',
        '- Markdown 链接 [文字](被引用.md)',
        '- 无关引用 [[别的笔记]]',
        '',
        '```',
        '代码块里的 [[被引用]] 不该改',
        '```',
        '',
      ].join('\n'),
      force: true,
    });
  });

  // 预览：应命中 5 处，且不含代码块那处、不含无关引用。
  const preview = await page.evaluate(async () => {
    return globalThis.zz.vault.previewRename({ from: '被引用.md', to: '已改名.md' });
  });
  assert.equal(preview.ok, true, 'previewRename 应成功');
  assert.equal(preview.data.edits.length, 1, '只有 引用方.md 受影响');
  assert.equal(preview.data.edits[0].count, 5, '应命中 5 处引用');
  assert.equal(preview.data.edits[0].path, '引用方.md');

  // 执行：改名 + 更新引用。
  const applied = await page.evaluate(async () => {
    return globalThis.zz.vault.renameWithRefs({ from: '被引用.md', to: '已改名.md' });
  });
  assert.equal(applied.ok, true, 'renameWithRefs 应成功');

  // 校验：引用方.md 的内容全部指向新名，代码块与无关引用保持原样。
  const after = readFileSync(path.join(vault, '引用方.md'), 'utf8');
  assert.ok(after.includes('[[已改名]]'), '裸双链应更新');
  assert.ok(after.includes('[[已改名|别名]]'), '带显示文字应更新');
  assert.ok(after.includes('[[已改名#小节]]'), '带锚点应更新');
  assert.ok(after.includes('![[已改名]]'), '嵌入应更新');
  assert.ok(after.includes('(已改名.md)'), 'Markdown 链接应更新');
  assert.ok(after.includes('[[别的笔记]]'), '无关引用不该动');
  assert.ok(after.includes('代码块里的 [[被引用]] 不该改'), '代码块里的字面量不该动');
  assert.equal(after.includes('[[被引用]]'), true, '代码块保留旧名（唯一保留处）');

  // 磁盘上旧文件消失、新文件存在。
  assert.equal(existsSync(path.join(vault, '被引用.md')), false, '旧文件应已改名');
  assert.equal(existsSync(path.join(vault, '已改名.md')), true, '新文件应存在');

  console.log('[e2e] ✅ CORE-02 重命名引用更新（5 种写法 + 代码块保护）冒烟通过');

  // 8. UI-03：右键菜单补齐的三个系统动作 + 侧栏拖拽调宽。
  //
  // 「显示所在目录」与「用系统应用打开」真的会调起 Finder/系统应用，
  // E2E 里逐个点会把测试机搞乱；所以这里只验证**通道本身**的守卫行为，
  // 菜单项顺序与文案用 DOM 断言。
  await page.locator('.sidebar .row', { hasText: 'note' }).first().click({ button: 'right' });
  await page.waitForSelector('.menu', { timeout: 5000 });
  const menuItems = await page.locator('.menu .item .label').allInnerTexts();
  assert.deepEqual(
    menuItems,
    ['用系统应用打开', '重命名', '显示所在目录', '移动到回收站'],
    `文件右键菜单项应齐全且不含「删除」，实际：${menuItems.join(' / ')}`,
  );

  // 越界路径必须被 core 的守卫拦住（renderer 不能借这两个通道读库外文件）。
  const outside = await page.evaluate(async () =>
    globalThis.zz.vault.revealInFolder({ relPath: '../../etc' }),
  );
  assert.equal(outside.ok, false, '越界路径应被拒绝');
  assert.equal(outside.error.code, 'ZZ_PATH_OUTSIDE_VAULT');

  // 可执行文件不能用系统打开（规则 6）。
  writeFileSync(path.join(vault, 'evil.sh'), '#!/bin/sh\necho hi\n', { mode: 0o755 });
  const evil = await page.evaluate(async () =>
    globalThis.zz.vault.openExternalFile({ relPath: 'evil.sh' }),
  );
  assert.equal(evil.ok, false, '可执行文件应被拒绝');
  assert.equal(evil.error.code, 'ZZ_INVALID_INPUT');

  // 拖拽调宽：拖 +100px 后宽度应跟着变，双击回 260。
  // 先把右键菜单关掉——它开着时 pointerdown 会先被菜单的 outside-click 处理器吃掉。
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.menu'), undefined, { timeout: 5000 });

  const handle = await page.locator('.sidebar .resizer').boundingBox();
  assert.ok(handle, '侧栏应有调宽手柄');
  const widthOf = () => page.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().width);
  const widthBefore = await widthOf();
  await page.mouse.move(handle.x + 2, handle.y + 200);
  await page.mouse.down();
  await page.mouse.move(handle.x + 102, handle.y + 200, { steps: 8 });
  await page.mouse.up();
  const widthAfter = await widthOf();
  assert.ok(
    Math.abs(widthAfter - (widthBefore + 100)) <= 6,
    `拖拽宽度应增加约 100px，实际 ${widthBefore} -> ${widthAfter}`,
  );

  await page.locator('.sidebar .resizer').dblclick();
  const widthReset = await widthOf();
  assert.equal(Math.round(widthReset), 260, '双击手柄应复位到 260px');

  // 底栏目录菜单：向上弹出，且不溢出窗口顶部。
  await page.locator('.footer .vault-button').click();
  await page.waitForSelector('.footer .pop', { timeout: 5000 });
  const popBox = await page.locator('.footer .pop').boundingBox();
  assert.ok(popBox.y >= 0, `弹出菜单不应溢出窗口顶部（y=${popBox.y}）`);
  await page.keyboard.press('Escape');

  console.log('[e2e] ✅ UI-03 右键菜单、系统动作守卫与侧栏拖拽调宽冒烟通过');
  console.log('[e2e] UI-01 端到端验收通过');
} finally {
  await app?.close();
  rmSync(work, { recursive: true, force: true });
}
