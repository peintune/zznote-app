/**
 * AI-13 验收：PDF 正文进索引，在真实 Electron 的索引 worker 里。
 *
 * 单测跑的是 Node。这里验证的是**打包产物**：`unpdf` 被 esbuild 打进
 * `dist/workers/index-worker.cjs`，在 Electron 的 worker 线程里加载并解析 PDF。
 * 这是单测覆盖不到的一层（MCP-01 就在这一层抓到过「单测全过、打包产物里 main() 从未执行」）。
 *
 * 1. PDF 里的词能被全文检索，而此前只有文件名；
 * 2. 问笔记（没配 AI 的只检索档）能把 PDF 内容作为证据给出来，文档类范围默认包含 PDF；
 * 3. 损坏的 PDF、扫描件、其实是 HTML 的 `.pdf` 不会拖垮索引，同库其他文件正常；
 * 4. 索引 worker 没有因为解析 PDF 而崩溃或卡死（索引状态仍然就绪）。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { chatFixture } from './chat-fixture.mjs';
import { launchApp, seedNote } from './harness.mjs';

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

/** 与 `packages/index/tests/helpers/make-pdf.ts` 同一个生成器（这里是 JS 版）。 */
function makePdf(pages) {
  const objects = [];
  const add = (body) => objects.push(body);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const font = 1;
  const pageIds = [];
  const pagesId = objects.length + pages.length * 2 + 1;
  for (const text of pages) {
    const escaped = text.replace(/[\\()]/g, '\\$&');
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const content = objects.length;
    add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R ` +
        `/Resources << /Font << /F1 ${font} 0 R >> >> >>`,
    );
    pageIds.push(objects.length);
  }
  add(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  );
  const pagesObj = objects.length;
  if (pagesObj !== pagesId) throw new Error('Pages 编号不符');
  add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  const catalog = objects.length;

  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const { page, vault, close } = await launchApp({
  prefix: 'zzai13-',
  seed(vault) {
    seedNote(vault, '笔记.md', '# 笔记\n\nmarkdown only walrus content.\n');
  },
});

let closeProvider;
try {
  // 在 app 启动**之后**再写入 PDF：走的是 watcher → worker 的增量路径，
  // 与用户把 PDF 拖进笔记库的真实情形一致，而不只是首次全量扫描。
  writeFileSync(
    path.join(vault, '合同.pdf'),
    makePdf(['The indemnification clause survives termination', 'Second page pelican']),
  );
  writeFileSync(path.join(vault, '损坏.pdf'), Buffer.from('%PDF-1.4\nthis is truncated garbage'));
  writeFileSync(path.join(vault, '其实是网页.pdf'), '<!doctype html><html><body>hi</body></html>');

  await page.waitForSelector('.sidebar .row', { timeout: 20000 });

  const search = (query) =>
    page.evaluate(async (q) => {
      const res = await window.zz.index.search({ query: q, limit: 10 });
      return res.ok ? res.data.hits.map((hit) => hit.path) : `error:${res.error?.code}`;
    }, query);

  // 等 worker 把 PDF 索引进去（单次 evaluate 内轮询，避免跨进程多轮等待与重建交错）。
  const indexed = await page.evaluate(async () => {
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      const res = await window.zz.index.search({ query: 'indemnification', limit: 5 });
      if (res.ok && res.data.hits.length > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
  });
  check('PDF 的正文被索引（worker 里的 unpdf 跑通了）', indexed);

  // ---- 1. 全文检索 ----
  const byContent = await search('indemnification');
  console.log(`   搜 indemnification: ${JSON.stringify(byContent)}`);
  check('按 PDF 里的词能搜到这份 PDF', Array.isArray(byContent) && byContent.includes('合同.pdf'));
  const secondPage = await search('pelican');
  check('第二页的内容也能搜到', Array.isArray(secondPage) && secondPage.includes('合同.pdf'));
  const markdown = await search('walrus');
  check('同库的 Markdown 不受影响', Array.isArray(markdown) && markdown.includes('笔记.md'));

  // ---- 2. 坏文件不拖垮索引 ----
  const broken = await search('truncated');
  check('损坏的 PDF 没有被当成有内容', Array.isArray(broken) && !broken.includes('损坏.pdf'));
  const status = await page.evaluate(async () => (await window.zz.index.status({})).data);
  console.log(`   索引状态: ${JSON.stringify(status)}`);
  check('索引仍然正常（没因坏 PDF 崩溃或卡死）', status?.files >= 4, `files=${status?.files}`);

  const names = await page.evaluate(async () => {
    const res = await window.zz.index.searchNames({ query: '损坏', limit: 5 });
    return res.ok ? res.data.files.map((f) => f.path) : [];
  });
  check('损坏的 PDF 仍能按文件名找到', names.includes('损坏.pdf'), JSON.stringify(names));

  // ---- 3. 问笔记：没配 AI 的检索档，PDF 作为证据 ----
  const asked = await page.evaluate(() =>
    window.zz.ai.ask({ question: 'indemnification clause termination', forceSearch: true }),
  );
  const sources = asked.ok ? asked.data.sources : [];
  console.log(`   问笔记出处: ${JSON.stringify(sources.map((s) => s.path))}`);
  check(
    '问笔记默认的文档类范围包含 PDF',
    sources.some((s) => s.path === '合同.pdf'),
  );
  const snippet = sources.find((s) => s.path === '合同.pdf')?.snippet ?? '';
  console.log(`   片段: ${JSON.stringify(snippet.slice(0, 80))}`);
  check('证据片段是 PDF 抽出的正文', /indemnification clause/i.test(snippet), snippet.slice(0, 40));
  // 这条守的是一个真实翻车点：片段曾经从磁盘按 UTF-8 读原文，
  // 对二进制 PDF 读出来的是文件结构（`2 0 obj << /Length 78 >> stream BT /F1`），用户看到的是乱码。
  check(
    '片段里没有 PDF 文件结构的字节',
    !/\bobj\b|\bendobj\b|\/Length|\bstream\b|\/F1/.test(snippet),
    snippet.slice(0, 60),
  );

  closeProvider = await chatFixture(page);
  // ---- 4. 自配模型界面能显示 PDF 证据 ----
  await page.keyboard.press('Meta+j');
  await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
  const dialog = page.locator('.ask-sidebar');
  await dialog.locator('.search textarea').fill('indemnification clause');
  await dialog.locator('.search textarea').press('Enter');
  await page.waitForSelector('.ask-sidebar .source', { timeout: 15000 });
  const shown = await dialog.locator('.source-path').allInnerTexts();
  check('界面里显示了 PDF 出处', shown.includes('合同.pdf'), shown.join('|'));
  await page.screenshot({ path: '/tmp/ai13-pdf-ask.png' });
} finally {
  if (closeProvider) await closeProvider();
  await close();
}

console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-13 PDF 正文进索引通过');
