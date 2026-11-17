/**
 * PV-03 验收：docx / xlsx / pptx 文档查看器。
 *
 * 独立成文件的原因与 PV-01/02 相同：`viewers.mjs` 已接近 400 行上限。
 *
 * 测试用的 OOXML 包**现场构造**（store 模式的 zip），而不是塞二进制 fixture：
 * 二进制在 review 时看不出内容，改一个字都要重新生成。
 *
 * 注意：`page.waitForFunction` 的闭包在浏览器上下文执行，用到的 `document`
 * 是页面全局而非 Node 全局，因此文件顶部关闭 `no-undef`。
 */

/* eslint-disable no-undef -- page.waitForFunction 的闭包在浏览器上下文执行 */
import assert from 'node:assert/strict';

import { launchApp } from './harness.mjs';

const { page, close } = await launchApp({ prefix: 'zznote-docs-e2e-' });

try {
  // 15. PV-03：docx / xlsx / pptx 解析。用 store 模式现场造包（真实 OOXML 结构）。
  // 造包用 Node 侧的最小 zip 写入器，避免为测试引依赖。
  function makeZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const [name, content] of Object.entries(entries)) {
      const nameBuf = Buffer.from(name, 'utf8');
      const data = Buffer.from(content, 'utf8');
      const crc = crc32(data);

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6);
      local.writeUInt16LE(0, 8);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      locals.push(local, nameBuf, data);

      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0x0800, 8);
      central.writeUInt32LE(crc, 16);
      central.writeUInt32LE(data.length, 20);
      central.writeUInt32LE(data.length, 24);
      central.writeUInt16LE(nameBuf.length, 28);
      central.writeUInt32LE(offset, 42);
      centrals.push(central, nameBuf);

      offset += 30 + nameBuf.length + data.length;
    }

    const centralBuf = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    const count = Object.keys(entries).length;
    end.writeUInt16LE(count, 8);
    end.writeUInt16LE(count, 10);
    end.writeUInt32LE(centralBuf.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralBuf, end]);
  }

  function crc32(buf) {
    let crc = 0xffffffff;
    for (const byte of buf) {
      crc ^= byte;
      for (let i = 0; i < 8; i += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // 三个文档写进笔记库。
  const docxBytes = makeZip({
    '[Content_Types].xml': '<Types/>',
    'word/document.xml':
      '<w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>合同标题</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>甲方：某某公司</w:t></w:r></w:p></w:p></w:body>',
  });
  const xlsxBytes = makeZip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="报价" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>单价</t></si><si><t>100</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData>',
  });
  const pptxBytes = makeZip({
    'ppt/slides/slide1.xml': '<p:sld><a:t>季度回顾</a:t><a:t>增长 30%</a:t></p:sld>',
  });

  for (const [name, bytes] of [
    ['文档/合同.docx', docxBytes],
    ['文档/报价.xlsx', xlsxBytes],
    ['文档/回顾.pptx', pptxBytes],
  ]) {
    await page.evaluate(
      async ({ path: relPath, base64 }) => {
        await globalThis.zz.vault.writeBinary({ relPath, base64 });
      },
      { path: name, base64: bytes.toString('base64') },
    );
  }

  // 直接验 IPC 解析（不必逐个点开界面，界面走同一条通道）。
  const docxParsed = await page.evaluate(() =>
    globalThis.zz.vault.readDoc({ relPath: '文档/合同.docx' }),
  );
  assert.equal(docxParsed.ok, true, `docx 应解析成功：${JSON.stringify(docxParsed).slice(0, 200)}`);
  assert.equal(docxParsed.data.kind, 'docx');
  assert.ok(docxParsed.data.text.includes('合同标题'), 'docx 正文应含标题');
  assert.equal(docxParsed.data.paragraphs?.[0]?.heading, 1, '应识别为一级标题');

  const xlsxParsed = await page.evaluate(() =>
    globalThis.zz.vault.readDoc({ relPath: '文档/报价.xlsx' }),
  );
  assert.equal(xlsxParsed.ok, true);
  assert.equal(xlsxParsed.data.sheets?.[0]?.name, '报价');
  assert.deepEqual(xlsxParsed.data.sheets?.[0]?.rows, [['单价', '100']], '应读出共享字符串');

  const pptxParsed = await page.evaluate(() =>
    globalThis.zz.vault.readDoc({ relPath: '文档/回顾.pptx' }),
  );
  assert.equal(pptxParsed.ok, true);
  assert.deepEqual(pptxParsed.data.slides?.[0], ['季度回顾', '增长 30%']);

  // 界面：xlsx 应渲染成表格。
  await page.locator('.sidebar .icon-button[title="重试"]').click();
  await page.waitForFunction(
    () => document.querySelector('.sidebar')?.textContent?.includes('文档'),
    undefined,
    { timeout: 10000 },
  );
  await page.locator('.sidebar .row', { hasText: '文档' }).first().click();
  await page.waitForFunction(
    () => document.querySelector('.sidebar')?.textContent?.includes('报价.xlsx'),
    undefined,
    { timeout: 10000 },
  );

  await page.locator('.sidebar .row', { hasText: '报价.xlsx' }).first().click();
  await page.waitForSelector('.xlsx-viewer table', { timeout: 15000 });
  const sheetText = await page.locator('.xlsx-viewer').innerText();
  assert.ok(sheetText.includes('单价'), '表格应显示单元格内容');

  // docx 界面。
  await page.locator('.sidebar .row', { hasText: '合同.docx' }).first().click();
  await page.waitForSelector('.docx-viewer', { timeout: 15000 });
  const docxText = await page.locator('.docx-viewer').innerText();
  assert.ok(docxText.includes('合同标题'), 'docx 查看器应显示正文');

  // pptx 界面。
  await page.locator('.sidebar .row', { hasText: '回顾.pptx' }).first().click();
  await page.waitForSelector('.pptx-viewer', { timeout: 15000 });
  const pptxText = await page.locator('.pptx-viewer').innerText();
  assert.ok(pptxText.includes('季度回顾'), 'pptx 查看器应显示幻灯片文字');

  console.log('[e2e] ✅ PV-03 文档查看器（docx/xlsx/pptx 解析与渲染）冒烟通过');

  console.log('[e2e] PV-03 端到端验收通过');
} finally {
  await close();
}
