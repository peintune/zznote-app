/**
 * UI-04 验收：人工测试反馈的 8 个问题的回归测试。
 *
 * 覆盖范围（每条都对应一个真实反馈）：
 * 1. 不同文件类型有不同颜色 + 不同图标；
 * 2. 保存不再报 `An object could not be cloned.`（Proxy 被交给 IPC）；
 * 3. 标题栏只有 AI 入口，侧栏开关在左下角悬浮；
 * 4. 标题栏没有设置按钮；
 * 5. 笔记里的图片能真正加载（相对路径必须映射到 vault 域）；
 * 6. 编辑器模式按钮是中文（不再是 WYSIWYG）；
 * 7. 分栏是「左源码右预览」，且两侧双向实时同步；
 * 8. 代码文件有语法高亮（hljs token + 多色）。
 *
 * 另外顺带守住两个此前存在但没人发现的 bug：
 * - 非 Markdown 文本文件改完不落盘；
 * - 保存后图片引用被破坏（断言磁盘内容仍含原始相对路径）。
 */
/* eslint-disable no-undef -- page.evaluate 的闭包在浏览器上下文执行（document 等是页面全局） */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zzui04-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
mkdirSync(path.join(vault, '附件', '2026-11'), { recursive: true });

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);
writeFileSync(path.join(vault, '附件', '2026-11', 'red.png'), png);
writeFileSync(
  path.join(vault, 'note.md'),
  '# 标题\n\n正文。\n\n![red](附件/2026-11/red.png)\n\n尾部段落。\n',
);
writeFileSync(
  path.join(vault, 'sample.js'),
  '// 注释\nconst greet = (name) => `hello ${name}`;\nlet n = 42;\nfunction add(a, b) { return a + b; }\n',
);
mkdirSync(path.join(vault, '项目'), { recursive: true });
writeFileSync(path.join(vault, '项目', 'a.xlsx'), 'x');
writeFileSync(path.join(vault, '报告.pdf'), 'x');

const officeFiles = [
  { name: '项目计划.DOCX', icon: 'file-word' },
  { name: '项目预算.xlsx', icon: 'file-excel' },
  { name: '项目汇报.ppt', icon: 'file-powerpoint' },
  { name: '演示文稿.pptx', icon: 'file-powerpoint' },
];
for (const { name } of officeFiles) writeFileSync(path.join(vault, name), 'fixture');

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

const app = await electron.launch({
  executablePath: electronPath,
  args: [desktopRoot, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  cwd: desktopRoot,
  env: { ...childEnv, ZZNOTE_E2E: '1', ZZNOTE_USER_DATA: userData, ZZNOTE_VAULT_ROOT: vault },
});

const page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.sidebar .row', { timeout: 20000 });
await page.waitForTimeout(1800);

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

// ---- 1. 文件类型图标与颜色 ----
const icons = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.sidebar .row')).map((row) => {
    const svg = row.querySelector('.type-icon');
    return {
      name: row.textContent?.trim(),
      color: svg?.style.color ?? '',
      path: svg?.querySelector('path')?.getAttribute('d')?.slice(0, 24) ?? '',
    };
  }),
);
console.log('图标:', JSON.stringify(icons, null, 1));
const colors = new Set(icons.map((i) => i.color).filter(Boolean));
check('不同类型文件有不同颜色', colors.size >= 3, `${colors.size} 种颜色`);
const paths = new Set(icons.map((i) => i.path));
check('不同类型文件有不同图标形状', paths.size >= 3, `${paths.size} 种形状`);

for (const { name, icon } of officeFiles) {
  const badge = page.locator(`[data-path="${name}"] [data-file-icon="${icon}"]`);
  check(`${name} 使用对应的办公软件标识`, (await badge.count()) === 1);
}

const filter = page.getByRole('button', { name: '筛选文件', exact: true });
await filter.click();
await page.getByRole('textbox', { name: '筛选文件' }).fill('项目汇报.ppt');
const filtered = page.locator('.filter-item [data-file-icon="file-powerpoint"]');
await filtered.waitFor();
await filtered.click();
await page.locator('.tab.active [data-file-icon="file-powerpoint"]').waitFor();
await page.locator('.viewer [data-file-icon="file-powerpoint"]').waitFor();
await filter.click();
await page.screenshot({ path: '/tmp/zznote-file-icons.png' });

// ---- 2. 保存不报错 ----
await page.locator('.sidebar .row', { hasText: 'note' }).first().click();
await page.waitForSelector('.tiptap-content', { timeout: 15000 });
// 点最后一个段落（图片在上面的段落里，`End` 落在图片段落会把它替换掉）
await page.locator('.tiptap-content p').last().click();
await page.keyboard.press('End');
await page.keyboard.type('保存测试');
await page.waitForTimeout(400);
await page.keyboard.press('Meta+s');
await page.waitForTimeout(1500);
const bar = await page.locator('.statusbar').innerText();
const disk = readFileSync(path.join(vault, 'note.md'), 'utf8');
check('保存无 clone 报错', !bar.includes('cloned'), bar.replace(/\n/g, '|'));
check('保存内容落盘', disk.includes('保存测试'), JSON.stringify(disk.slice(-30)));
check('保存后图片引用仍在', disk.includes('![red](附件/2026-11/red.png)'), JSON.stringify(disk));

// ---- 3. 图片能显示 ----
// 注意：ProseMirror 会在图片前后插 `<img class="ProseMirror-separator">` 占位，
// 它们没有 src，直接 querySelector('img') 会抓到占位图而不是真图。
const img = await page.evaluate(() => {
  const el = document.querySelector('.tiptap-content img:not(.ProseMirror-separator)');
  return el
    ? {
        src: el.getAttribute('src'),
        resolved: el.src,
        loaded: el.complete && el.naturalWidth > 0,
      }
    : null;
});
check('图片已渲染', img !== null, JSON.stringify(img));
check(
  '图片 src 走了 vault 域',
  (img?.src ?? '').startsWith('zznote-file://vault/'),
  img?.src ?? '',
);
check('图片真的加载成功', img?.loaded === true, img ? `resolved=${img.resolved}` : '');

// ---- 4. 分栏：左源码右预览 + 双向同步 ----
await page.locator('.modes button', { hasText: '分栏' }).click();
await page.waitForTimeout(900);
const boxes = await page.evaluate(() => {
  const src = document.querySelector('.source')?.getBoundingClientRect();
  const tip = document.querySelector('.tiptap-host')?.getBoundingClientRect();
  return { srcLeft: src?.left, tipLeft: tip?.left, srcW: src?.width, tipW: tip?.width };
});
check('分栏左侧是源码', (boxes.srcLeft ?? 0) < (boxes.tipLeft ?? 0), JSON.stringify(boxes));
check('两栏都有宽度', (boxes.srcW ?? 0) > 100 && (boxes.tipW ?? 0) > 100);

// 改左边源码，右边预览应更新
await page.locator('.source').click();
await page.keyboard.press('Meta+End');
await page.keyboard.type('\n源码新增一行');
await page.waitForTimeout(1500);
const rightAfter = await page.locator('.tiptap-content').innerText();
check(
  '改源码后右侧实时更新',
  rightAfter.includes('源码新增一行'),
  JSON.stringify(rightAfter.slice(-30)),
);

// 改右边预览，左边源码应更新
await page.locator('.tiptap-content').click();
await page.keyboard.press('End');
await page.keyboard.type('右侧新增');
await page.waitForTimeout(1200);
const leftAfter = await page.locator('.source').inputValue();
check('改预览后左侧实时更新', leftAfter.includes('右侧新增'), JSON.stringify(leftAfter.slice(-30)));

await page.screenshot({ path: '/tmp/zz-ui04-split.png' });

// ---- 5. WYSIWYG 文案换成中文 ----
const modeLabels = await page.locator('.modes button').allInnerTexts();
check('模式按钮是中文', modeLabels.includes('所见即所得'), modeLabels.join(' / '));

// ---- 6. 代码文件语法高亮 ----
// 前一步在 note.md 里改过内容（分栏同步那段测试），所以这里是**未保存**状态。
// UI-07 起切换笔记会弹未保存拦截，必须显式处理——否则文件根本没打开，
// 断言就会误报「没有高亮」。
await page.locator('[data-path="sample.js"]').click();
await page.waitForTimeout(600);
const guard = page.locator('[role="dialog"]');
if ((await guard.count()) > 0) {
  // 这段内容已经验证过落盘，直接丢弃即可。
  await guard.locator('button', { hasText: '不保存' }).click();
}
await page.waitForSelector('.mirror', { timeout: 15000 });
await page.waitForTimeout(1200);
const hl = await page.evaluate(() => {
  const spans = document.querySelectorAll(
    '.mirror .hljs-keyword, .mirror .hljs-string, .mirror .hljs-number, .mirror .hljs-title, .mirror .hljs-function',
  );
  return {
    count: spans.length,
    classes: Array.from(spans)
      .slice(0, 5)
      .map((s) => s.className),
    colors: Array.from(spans)
      .slice(0, 5)
      .map((s) => getComputedStyle(s).color),
  };
});
console.log('高亮:', JSON.stringify(hl));
check('代码文件有语法高亮 token', hl.count > 0, `${hl.count} 个`);
const hlColors = new Set(hl.colors);
check('高亮有多种颜色', hlColors.size >= 2, Array.from(hlColors).join(' '));
await page.screenshot({ path: '/tmp/zz-ui04-code.png' });

// ---- 7. 代码文件能保存 ----
await page.locator('.source').click();
await page.keyboard.press('Meta+End');
await page.keyboard.type('\n// 保存代码');
await page.waitForTimeout(300);
await page.keyboard.press('Meta+s');
await page.waitForTimeout(1200);
const jsDisk = readFileSync(path.join(vault, 'sample.js'), 'utf8');
check('代码文件能保存', jsDisk.includes('保存代码'), JSON.stringify(jsDisk.slice(-25)));

// ---- 8. 标题栏只有 AI 入口，左下角有悬浮开关 ----
const titleBtns = await page.locator('.titlebar button').count();
check(
  '标题栏只有 AI 入口',
  titleBtns === 1 && (await page.locator('.titlebar .ai-toggle').count()) === 1,
  `${titleBtns} 个`,
);
// 收起侧栏后出现悬浮按钮
await page.evaluate(() =>
  localStorage.setItem('zznote.ui', JSON.stringify({ sidebarVisible: false })),
);
await page.reload();
await page.waitForSelector('.shell', { timeout: 15000 });
await page.waitForTimeout(1500);
const fab = await page.locator('.sidebar-fab').count();
const fabBox = fab ? await page.locator('.sidebar-fab').boundingBox() : null;
check('左下角有悬浮侧栏开关', fab === 1, `位置 ${JSON.stringify(fabBox)}`);
check('悬浮按钮在左下', fabBox !== null && fabBox.x < 100 && fabBox.y > 300);
await page.screenshot({ path: '/tmp/zz-ui04-fab.png' });

// ---- 9. WYSIWYG 里的代码块也有高亮（不只是文件查看器） ----
await page.locator('.sidebar-fab').click();
await page.waitForTimeout(600);
writeFileSync(
  path.join(vault, 'code-note.md'),
  '# 代码笔记\n\n```js\nconst x = 1;\nfunction hi() { return "y"; }\n```\n',
);
// 树需要刷新才能看到新文件
await page.locator('.sidebar footer').getByRole('button', { name: '更多', exact: true }).click();
await page.getByRole('menuitem', { name: '刷新文件列表', exact: true }).click();
await page.waitForSelector('.sidebar .row:has-text("code-note")', { timeout: 10000 });
await page.locator('.sidebar .row', { hasText: 'code-note' }).first().click();
await page.waitForSelector('.tiptap-content pre', { timeout: 15000 });
await page.waitForTimeout(1200);
const codeHl = await page.evaluate(() => {
  const spans = document.querySelectorAll(
    '.tiptap-content pre .hljs-keyword, .tiptap-content pre .hljs-string, .tiptap-content pre .hljs-title',
  );
  return {
    count: spans.length,
    colors: Array.from(spans).map((s) => getComputedStyle(s).color),
  };
});
check('WYSIWYG 代码块有高亮 token', codeHl.count > 0, `${codeHl.count} 个`);
check('WYSIWYG 代码块高亮有颜色', new Set(codeHl.colors).size >= 2, codeHl.colors.join(' '));
await page.screenshot({ path: '/tmp/zz-ui04-wysiwyg-code.png' });

await app.close();

if (process.exitCode === 1) {
  console.error('[e2e] ❌ UI-04 有失败项');
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}
rmSync(work, { recursive: true, force: true });
console.log('[e2e] ✅ UI-04 八项反馈全部通过');
