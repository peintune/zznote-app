/**
 * UI-06 验收：会话恢复 + 粘贴图片全链路。
 *
 * 两件事合在一个脚本里，因为它们共享同一套「打开 → 操作 → 重启」流程：
 * - 粘贴图片：剪贴板 → 附件目录 → 节点 → 显示 → Markdown → 重开仍在；
 * - 会话恢复：重启后标签与当前笔记回来，失效路径被跳过。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zzui06-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
mkdirSync(path.join(vault, '笔记'), { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# 标题\n\n');
writeFileSync(path.join(vault, 'second.md'), '# 第二篇\n');
writeFileSync(path.join(vault, '笔记', '深处.md'), '# 深处的笔记\n');
writeFileSync(path.join(vault, '会被删.md'), '# 待删\n');

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

function launch() {
  return electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, '--no-sandbox', '--disable-gpu'],
    cwd: desktopRoot,
    env: { ...childEnv, ZZNOTE_E2E: '1', ZZNOTE_USER_DATA: userData, ZZNOTE_VAULT_ROOT: vault },
  });
}

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

let app = await launch();
let page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.sidebar .row', { timeout: 20000 });
await page.waitForTimeout(1800);

// ---- 1. 粘贴图片全链路 ----
await page.locator('.sidebar .row', { hasText: 'note' }).first().click();
await page.waitForSelector('.tiptap-content', { timeout: 15000 });
await page.waitForTimeout(600);
await page.locator('.tiptap-content p').last().click();
await page.keyboard.press('End');

const pasted = await page.evaluate(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 30;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e63c28';
  ctx.fillRect(0, 0, 40, 30);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'no blob';
  const file = new File([blob], 'pasted.png', { type: 'image/png' });
  const dt = new DataTransfer();
  dt.items.add(file);
  const target = document.querySelector('.tiptap-content');
  if (!target) return 'no editor';
  target.focus();
  target.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
  );
  return 'ok';
});
check('粘贴事件已派发', pasted === 'ok', pasted);
await page.waitForTimeout(2200);

const attach = existsSync(path.join(vault, '附件'))
  ? readdirSync(path.join(vault, '附件'), { recursive: true }).filter((f) =>
      String(f).endsWith('.png'),
    )
  : [];
check('图片写进附件目录', attach.length === 1, JSON.stringify(attach));

const imgInfo = await page.evaluate(() => {
  const imgs = Array.from(document.querySelectorAll('.tiptap-content img')).filter(
    (i) => !i.classList.contains('ProseMirror-separator'),
  );
  return imgs.map((i) => ({
    src: i.getAttribute('src'),
    loaded: i.complete && i.naturalWidth > 0,
  }));
});
check(
  '节点已插入并加载',
  imgInfo.length === 1 && imgInfo[0]?.loaded === true,
  JSON.stringify(imgInfo),
);
check('src 走 vault 域', (imgInfo[0]?.src ?? '').startsWith('zznote-file://vault/'));

await page.keyboard.press('Meta+s');
await page.waitForTimeout(1400);
const md = readFileSync(path.join(vault, 'note.md'), 'utf8');
check(
  'Markdown 存相对路径',
  /!\[\]\(附件\/\d{4}-\d{2}\/粘贴-[^)]+\.png\)/.test(md),
  JSON.stringify(md),
);

// ---- 2. 打开多个标签（含子目录）后重启 ----
await page.locator('.sidebar .row', { hasText: 'second' }).first().click();
await page.waitForTimeout(500);
await page.locator('.sidebar .row', { hasText: '笔记' }).first().click();
await page.waitForTimeout(600);
await page.locator('.sidebar .row', { hasText: '深处' }).first().click();
await page.waitForTimeout(800);

const beforeTabs = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.tab')).map((t) => t.textContent?.trim()),
);
console.log(`   重启前标签: ${JSON.stringify(beforeTabs)}`);
check('重启前有多个标签', beforeTabs.length >= 3, `${beforeTabs.length} 个`);

await app.close();

// ---- 3. 重启：会话应恢复 ----
app = await launch();
page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.shell', { timeout: 20000 });
await page.waitForTimeout(2500);

const afterTabs = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.tab')).map((t) => t.textContent?.trim()),
);
console.log(`   重启后标签: ${JSON.stringify(afterTabs)}`);
check(
  '重启后标签恢复',
  afterTabs.length === beforeTabs.length,
  `${afterTabs.length} vs ${beforeTabs.length}`,
);

// 断言「当前激活的是上次那篇」——不能只看标签列表里有没有它，
// 那只说明标签在，不说明它在前台。
const activeTab = await page.evaluate(() => {
  const el = document.querySelector('.tab.active, .tab[aria-selected="true"]');
  return el?.textContent?.trim() ?? null;
});
console.log(`   重启后激活标签: ${JSON.stringify(activeTab)}`);
check('激活的是上次那篇（深处）', activeTab?.includes('深处') === true, activeTab ?? 'none');

const editorAlive = await page.evaluate(() => !!document.querySelector('.tiptap-content'));
check('编辑器已加载恢复的笔记', editorAlive);

const treeRevealed = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.sidebar .row')).some((r) =>
    r.textContent?.includes('深处'),
  ),
);
check('文件树展开到该笔记', treeRevealed);

// 当前激活的是「深处」，它没有图片；切回 note 验证图片仍能显示
// （这一步才是「重启后图片还活着」的真正断言：内置协议 URL 是每次运行时
// 重新生成的，不依赖任何持久化的绝对路径）。
await page.locator('.sidebar .row', { hasText: 'note' }).first().click();
await page.waitForTimeout(1200);
const imgBack = await page.evaluate(() => {
  const imgs = Array.from(document.querySelectorAll('.tiptap-content img')).filter(
    (i) => !i.classList.contains('ProseMirror-separator'),
  );
  return imgs.map((i) => ({ loaded: i.complete && i.naturalWidth > 0 }));
});
check(
  '重启后图片仍能显示',
  imgBack.length === 1 && imgBack[0]?.loaded === true,
  JSON.stringify(imgBack),
);

await app.close();

// ---- 4. 删除一篇后重启：失效路径应被跳过 ----
writeFileSync(path.join(vault, 'temp.md'), '# 临时\n');
app = await launch();
page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.sidebar .row', { timeout: 20000 });
await page.waitForTimeout(1800);
await page.locator('.sidebar .row', { hasText: 'temp' }).first().click();
await page.waitForTimeout(700);
const tabsWithTemp = await page.evaluate(() => document.querySelectorAll('.tab').length);
console.log(`   加了一个临时标签，共 ${tabsWithTemp} 个`);
await app.close();

// 从磁盘删掉，再重启
const { unlinkSync } = await import('node:fs');
unlinkSync(path.join(vault, 'temp.md'));

app = await launch();
page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('.shell', { timeout: 20000 });
await page.waitForTimeout(2500);
const tabsAfterDelete = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.tab')).map((t) => t.textContent?.trim()),
);
console.log(`   删除后重启的标签: ${JSON.stringify(tabsAfterDelete)}`);
check('失效路径被跳过', !tabsAfterDelete.join('').includes('temp'), tabsAfterDelete.join(' | '));
check('其余标签正常恢复', tabsAfterDelete.length === tabsWithTemp - 1, `${tabsAfterDelete.length}`);

const noError = await page.evaluate(() => !document.body.innerText.includes('不存在'));
check('没有报错弹窗', noError);

await page.screenshot({ path: '/tmp/ui06-restore.png' });
await app.close();
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ UI-06 会话恢复与粘贴全链路通过');
