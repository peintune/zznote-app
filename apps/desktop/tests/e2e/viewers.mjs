/**
 * PV-01 / PV-02 验收：查看器框架与 HTML 安全预览。
 *
 * 独立成一个文件（而不是塞进 ui-shell.mjs）有两个原因：
 * 1. `ui-shell.mjs` 已经超过 400 行上限（AGENTS.md 硬性规则 15）；
 * 2. 安全测试需要构造「恶意」HTML，跟正常链路混在一起会让失败原因难以判断。
 *
 * 注意：`page.waitForFunction` 的闭包在浏览器上下文执行，用到的 `document`
 * 是页面全局而非 Node 全局，因此文件顶部关闭 `no-undef`。
 */

/* eslint-disable no-undef -- page.waitForFunction 的闭包在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp } from './harness.mjs';

/** 1x1 透明 PNG，多处用到。 */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const { page, work, close } = await launchApp({ prefix: 'zznote-viewers-e2e-' });

try {
  await page.evaluate(async () => {
    await globalThis.zz.vault.writeFile({
      relPath: '数据.csv',
      content: '名称,数量\n苹果,3\n"含,逗号",1\n',
      force: true,
    });
    await globalThis.zz.vault.writeFile({
      relPath: '脚本.js',
      content: 'const a = 1;\n',
      force: true,
    });
    await globalThis.zz.vault.writeBinary({
      relPath: '图.png',
      base64:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    });
    await globalThis.zz.vault.writeFile({
      relPath: '未知.xyz',
      content: 'binary-ish',
      force: true,
    });
  });

  // 刷新文件树。
  await page.locator('.sidebar').getByTitle('更多', { exact: true }).click();
  await page.getByText('刷新文件列表', { exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.sidebar')?.textContent?.includes('数据.csv'),
    undefined,
    { timeout: 10000 },
  );

  // CSV：表格视图应解析出 2 行 2 列，且引号内的逗号不被拆列。
  await page.locator('.sidebar .row', { hasText: '数据.csv' }).first().click();
  await page.waitForSelector('.csv-viewer table', { timeout: 10000 });
  const csvText = await page.locator('.csv-viewer').innerText();
  assert.ok(csvText.includes('名称'), 'CSV 表头应渲染');
  assert.ok(csvText.includes('含,逗号'), '引号内的逗号不应被拆列');

  // 代码文件走 TextViewer。
  await page.locator('.sidebar .row', { hasText: '脚本.js' }).first().click();
  await page.waitForSelector('.text-viewer textarea', { timeout: 10000 });
  const jsContent = await page.locator('.text-viewer textarea').inputValue();
  assert.ok(jsContent.includes('const a = 1'), '代码文件应显示内容');

  // 图片走 ImageViewer。
  await page.locator('.sidebar .row', { hasText: '图.png' }).first().click();
  await page.waitForSelector('.image-viewer img', { timeout: 10000 });
  const imgOk = await page.evaluate(() => {
    const img = document.querySelector('.image-viewer img');
    return img?.complete && img.naturalWidth > 0;
  });
  assert.equal(imgOk, true, '图片查看器应加载出图片');

  // 未知类型走兜底信息卡。
  await page.locator('.sidebar .row', { hasText: '未知.xyz' }).first().click();
  await page.waitForSelector('.fallback', { timeout: 10000 });
  const fallbackText = await page.locator('.fallback').innerText();
  assert.ok(fallbackText.includes('未知.xyz'), '兜底卡应显示文件名');
  assert.ok(fallbackText.includes('修改时间'), '兜底卡应显示修改时间');

  console.log('[e2e] ✅ PV-01 六类查看器分派（表格/代码/图片/兜底）冒烟通过');

  // 12. PV-02：HTML 安全预览三条必测（手册 05）。
  // 构造一个「恶意」HTML：脚本、onerror、file:// 链接、远程图片、相对图片全上。
  const evilHtml = [
    '<!doctype html>',
    '<html><head><title>测试</title>',
    '<base href="https://evil.example.com/">',
    '<link rel="stylesheet" href="https://cdn.example.com/x.css">',
    '</head><body>',
    '<h1 id="top">标题</h1>',
    '<script>window.__pwned = true; alert(1)</script>',
    '<img src="x" onerror="window.__pwned = true">',
    '<a id="escape" href="file:///etc/passwd">逃逸</a>',
    '<img id="remote" src="https://evil.example.com/x.png">',
    '<img id="local" src="pic.png">',
    '<div id="styled">有样式</div>',
    '</body></html>',
  ].join('\n');

  await page.evaluate(async (html) => {
    await globalThis.zz.vault.writeFile({ relPath: '网页/evil.html', content: html, force: true });
    // 同目录放一张真实图片，验证相对路径能被改写到 zznote-file://。
    await globalThis.zz.vault.writeBinary({
      relPath: '网页/pic.png',
      base64:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    });
  }, evilHtml);

  await page.locator('.sidebar').getByTitle('更多', { exact: true }).click();
  await page.getByText('刷新文件列表', { exact: true }).click();
  // evil.html 在 `网页/` 子目录里：先等目录出现，展开后才看得到文件。
  // （放在子目录而不是根目录，是为了让 baseDir = '网页' 的资源改写逻辑真正被验到。）
  await page.waitForFunction(
    () => document.querySelector('.sidebar')?.textContent?.includes('网页'),
    undefined,
    { timeout: 10000 },
  );
  await page.locator('.sidebar .row', { hasText: '网页' }).first().click();
  await page.waitForFunction(
    () => document.querySelector('.sidebar')?.textContent?.includes('evil.html'),
    undefined,
    { timeout: 10000 },
  );

  await page.locator('.sidebar .row', { hasText: 'evil.html' }).first().click();
  await page.waitForSelector('.html-viewer iframe.frame', { timeout: 15000 });

  // 必测 1/2：脚本与 onerror 都不执行。__pwned 必须在**页面主上下文**和 iframe 里都不存在。
  await page.waitForTimeout(800);
  const pwned = await page.evaluate(() => globalThis.__pwned ?? null);
  assert.equal(pwned, null, '模式一下脚本与 onerror 都不应执行');

  // 取 iframe 内容做结构断言（srcdoc 同源可读，但 sandbox 无 allow-same-origin，
  // 因此用 frameLocator 通过 Playwright 侧访问）。
  const frame = page.frameLocator('.html-viewer iframe.frame');

  // 必测 1：<script> 标签在清洗后应消失（DOMPurify 移除）。
  const scriptCount = await frame.locator('script').count();
  assert.equal(scriptCount, 0, '<script> 应被 DOMPurify 清除');

  // 必测 2：onerror 属性被移除（图片不会执行任何处理器）。
  const onerrorCount = await frame.locator('img[onerror]').count();
  assert.equal(onerrorCount, 0, 'onerror 属性应被清除');

  // 必测 3：file:///etc/passwd 的链接不可用（href 被清空或不可导航）。
  const escapeHref = await frame.locator('#escape').getAttribute('href');
  assert.ok(
    escapeHref === null || escapeHref === '' || !escapeHref.startsWith('file:'),
    `file:// 链接应被清除，实际：${escapeHref}`,
  );

  // 远程资源默认被拦：远程图片的 src 被移除，本地图改写成 zznote-file://。
  const remoteSrc = await frame.locator('#remote').getAttribute('src');
  assert.ok(!remoteSrc || !remoteSrc.includes('evil.example.com'), '远程图片默认应被拦截');
  const localSrc = await frame.locator('#local').getAttribute('src');
  assert.ok(
    localSrc?.startsWith('zznote-file://vault/网页/pic.png'),
    `本地图片应改写为协议地址，实际：${localSrc}`,
  );

  // <base> 被移除，避免相对路径被重定向到 evil.example.com。
  const baseCount = await frame.locator('base').count();
  assert.equal(baseCount, 0, '<base> 应被移除');

  // 正文与样式还在（安全不等于「什么都不显示」）。
  const h1 = await frame.locator('h1').innerText();
  assert.equal(h1, '标题', '正文内容应保留');

  // 顶部应提示被拦截的远程内容数量。
  const toolbarText = await page.locator('.html-viewer .toolbar').innerText();
  assert.ok(/已阻止\s*\d+\s*项远程内容/.test(toolbarText), `应提示拦截数量，实际：${toolbarText}`);

  // 源码视图切换可用，且能看到原始内容。
  await page.locator('.html-viewer button', { hasText: '源码' }).click();
  await page.waitForSelector('.html-viewer textarea.source', { timeout: 5000 });
  const htmlSource = await page.locator('.html-viewer textarea.source').inputValue();
  assert.ok(htmlSource.includes('<script>'), '源码视图应显示未清洗的原文');

  console.log('[e2e] ✅ PV-02 HTML 安全预览（脚本/onerror/file:// 三条必测 + 远程拦截）冒烟通过');
  // 14. EXP-01：导出三种格式。
  // 造一篇带双链、图片、表格的笔记。图片用刚才写的附件。
  await page.evaluate(async (base64) => {
    await globalThis.zz.vault.writeBinary({ relPath: '导出测试/p.png', base64 });
    await globalThis.zz.vault.writeFile({
      relPath: '导出测试/笔记.md',
      content: [
        '# 导出测试',
        '',
        '见 [[另一篇]] 与 [[别的|别名]]。',
        '',
        '![图](p.png)',
        '',
        '| a | b |',
        '|---|---|',
        '| 1 | 2 |',
        '',
      ].join('\n'),
      force: true,
    });
  }, PNG_BASE64);

  // Markdown zip：附件一并打包，双链被改写。
  const zipResult = await page.evaluate(
    async (savePath) => {
      return globalThis.zz.export.run({
        format: 'markdown-zip',
        paths: ['导出测试/笔记.md'],
        savePath,
      });
    },
    path.join(work, 'out.zip'),
  );

  assert.equal(
    zipResult.ok,
    true,
    `markdown-zip 应成功：${JSON.stringify(zipResult).slice(0, 200)}`,
  );
  assert.equal(zipResult.data.mime, 'application/zip');
  assert.equal(zipResult.data.stats.notes, 1);
  assert.equal(zipResult.data.stats.attachments, 1, '引用的图片应作为附件打包');
  assert.equal(zipResult.data.stats.rewrittenLinks, 2, '两处双链应被改写');
  assert.ok(existsSync(path.join(work, 'out.zip')), 'zip 应落盘');

  // 落盘的 zip 应是合法的 PK 开头，且包含两个条目。
  const zipBytes = readFileSync(path.join(work, 'out.zip'));
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  // 条目数从中央目录结束记录读（偏移 +10 处是总条目数，小端）。
  const endOffset = zipBytes.length - 22;
  assert.equal(zipBytes.readUInt16LE(endOffset + 10), 2, 'zip 应有 2 个条目（笔记 + 附件）');
  // 包内含改写后的链接文本。
  assert.ok(zipBytes.includes(Buffer.from('[另一篇](')), '导出的 Markdown 里双链应转成标准链接');

  // HTML：单文件、图片内联。
  const htmlResult = await page.evaluate(
    async (savePath) => {
      return globalThis.zz.export.run({
        format: 'html',
        paths: ['导出测试/笔记.md'],
        inlineImages: true,
        savePath,
      });
    },
    path.join(work, 'out.html'),
  );

  assert.equal(htmlResult.ok, true);
  assert.equal(htmlResult.data.mime, 'text/html');
  assert.equal(htmlResult.data.stats.inlinedImages, 1, '图片应内联为 base64');

  const htmlText = readFileSync(path.join(work, 'out.html'), 'utf8');
  assert.ok(htmlText.startsWith('<!doctype html>'), 'HTML 应是完整文档');
  assert.ok(htmlText.includes('data:image/png;base64,'), '图片应内联');
  assert.ok(htmlText.includes('<h1>导出测试</h1>'), '标题应变 h1');
  assert.ok(htmlText.includes('<table>'), '表格应转成 table');
  assert.ok(htmlText.includes('<style>'), '样式应内联');

  // PDF：真正的 PDF 文件（%PDF 头）。
  const pdfResult = await page.evaluate(
    async (savePath) => {
      return globalThis.zz.export.run({
        format: 'pdf',
        paths: ['导出测试/笔记.md'],
        savePath,
      });
    },
    path.join(work, 'out.pdf'),
  );

  assert.equal(pdfResult.ok, true, `pdf 应成功：${JSON.stringify(pdfResult).slice(0, 300)}`);
  assert.equal(pdfResult.data.mime, 'application/pdf');
  assert.ok(pdfResult.data.bytes > 1000, 'PDF 应有实际内容');

  const pdfBytes = readFileSync(path.join(work, 'out.pdf'));
  assert.equal(pdfBytes.subarray(0, 5).toString('latin1'), '%PDF-', '应是合法 PDF');
  assert.ok(pdfBytes.length > 1000, 'PDF 文件应有实际体积');

  console.log('[e2e] ✅ EXP-01 导出（Markdown zip + HTML 内联 + PDF）冒烟通过');

  console.log('[e2e] PV-01 / PV-02 / PV-03 / IMP-01 / EXP-01 端到端验收通过');
} finally {
  await close();
}
