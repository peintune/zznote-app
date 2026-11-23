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

function makePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 160 120] /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 160 120] /Contents 6 0 R >>',
    ...['1 0 0 rg', '0 0 1 rg'].map((color) => {
      const content = `${color}\n10 10 140 100 re f\n`;
      return `<< /Length ${content.length} >>\nstream\n${content}endstream`;
    }),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = String(pdf.length).padStart(10, '0');
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${offset} 00000 n \n`;
  });
  return Buffer.from(
    pdf +
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n` +
      `<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`,
    'ascii',
  );
}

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

  // 写进笔记库，经真实查看器加载。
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
    'ppt/slides/slide2.xml':
      '<p:sld><a:p><a:r><a:t>合并 </a:t></a:r><a:r><a:t>文本</a:t></a:r></a:p></p:sld>',
    'docProps/thumbnail.png': Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfsAAAAASUVORK5CYII=',
      'base64',
    ),
  });

  const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';
  const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const slideTitles = ['第一页', '第二页 · 预算', '第三页', '第四页', '第五页', '第六页'];
  const pptxSlides = makeZip({
    'ppt/presentation.xml':
      `<p:presentation xmlns:p="${presentation}" xmlns:r="${relationship}">` +
      '<p:sldIdLst>' +
      slideTitles.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('') +
      '</p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      slideTitles
        .map((_, i) => i + 1)
        .map(
          (i) =>
            `<Relationship Id="rId${i}" Type="${relationship}/slide" Target="slides/slide${i}.xml"/>`,
        )
        .join('') +
      '</Relationships>',
    ...Object.fromEntries(
      slideTitles.map((title, i) => [
        `ppt/slides/slide${i + 1}.xml`,
        `<p:sld xmlns:p="${presentation}" xmlns:a="${drawing}"><p:cSld><p:spTree><p:sp>` +
          '<p:nvSpPr><p:cNvPr id="1" name="Caption"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
          '<p:spPr><a:xfrm><a:off x="200000" y="200000"/><a:ext cx="6000000" cy="1000000"/>' +
          '</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
          `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${title}</a:t></a:r></a:p>` +
          '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
      ]),
    ),
  });

  for (const [name, bytes] of [
    ['文档/合同.docx', docxBytes],
    ['文档/报价.xlsx', xlsxBytes],
    ['文档/回顾.pptx', pptxBytes],
    ['文档/预算.pptx', pptxSlides],
    ['文档/分页.pdf', makePdf()],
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
  assert.deepEqual(pptxParsed.data.slides?.[1], ['合并 文本']);

  // 界面：xlsx 应渲染成表格。
  await page.locator('.sidebar').getByTitle('更多', { exact: true }).click();
  await page.getByRole('menuitem', { name: '刷新文件列表' }).click();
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
  await page.locator('.pptx-viewer').getByText('季度回顾', { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const thumbnail = document.querySelector('.pptx-viewer img.thumbnail');
    return thumbnail?.complete && thumbnail.naturalWidth > 0;
  });
  const layout = await page.locator('.main .content').evaluate((element) => {
    const tabs = element.previousElementSibling;
    const style = getComputedStyle(element);
    const tabStyle = tabs && getComputedStyle(tabs);
    return {
      above:
        tabs?.classList.contains('tabbar') &&
        tabs.getBoundingClientRect().bottom <= element.getBoundingClientRect().top,
      insets: [parseFloat(style.marginLeft), parseFloat(style.marginRight)],
      tabsInsets: [parseFloat(tabStyle?.marginLeft), parseFloat(tabStyle?.marginRight)],
      borders: [
        style.borderTopWidth,
        style.borderRightWidth,
        style.borderBottomWidth,
        style.borderLeftWidth,
      ],
    };
  });
  assert.ok(layout.above, '文件标签位于内容上方');
  assert.ok(layout.insets.every((inset) => inset >= 12));
  assert.deepEqual(layout.tabsInsets, layout.insets);
  assert.deepEqual(layout.borders, ['0px', '0px', '0px', '0px']);

  await page.locator('[data-path="文档/预算.pptx"]').click();
  const frame = page.frameLocator('iframe[title="PowerPoint"]');
  await frame.locator('[data-slide-index="0"] [data-mounted]').getByText('第一页').waitFor();
  await frame.locator('[data-slide-index="1"] [data-mounted]').getByText('第二页 · 预算').waitFor();
  assert.equal(await frame.locator('body').evaluate(() => typeof window.zz), 'undefined');
  const scrollArea = frame.locator('#slides');
  const frameBounds = await scrollArea.boundingBox();
  assert.ok(frameBounds);
  const slideHeight = await frame
    .locator('[data-slide-index="0"]')
    .evaluate((el) => el.clientHeight);
  const pageIndicator = page.locator('.presentation-pages output');
  assert.equal((await pageIndicator.innerText()).trim(), '1 / 6');
  await page.mouse.move(
    frameBounds.x + frameBounds.width / 2,
    frameBounds.y + frameBounds.height / 2,
  );
  await page.mouse.wheel(0, slideHeight);
  await page.waitForFunction(
    () => document.querySelector('.presentation-pages output')?.textContent?.trim() === '2 / 6',
  );
  assert.ok(await scrollArea.evaluate((el) => el.scrollTop > 0));
  await page.getByRole('button', { name: '上一页', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.presentation-pages output')?.textContent?.trim() === '1 / 6',
  );
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.presentation-pages output')?.textContent?.trim() === '2 / 6',
  );
  await page.mouse.move(
    frameBounds.x + frameBounds.width / 2,
    frameBounds.y + frameBounds.height / 2,
  );
  await page.mouse.wheel(0, slideHeight * 8);
  await page.waitForFunction(
    () => document.querySelector('.presentation-pages output')?.textContent?.trim() === '6 / 6',
  );
  await frame.locator('[data-slide-index="5"] [data-mounted]').getByText('第六页').waitFor();

  await page.locator('[data-path="文档/分页.pdf"]').click();
  async function pageColor(number) {
    const surface = page.locator(`.pdf-viewer canvas[data-page="${number}"]`);
    await surface.waitFor();
    return surface.evaluate((canvas) => [
      ...canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data,
    ]);
  }
  assert.deepEqual(await pageColor(1), [255, 0, 0, 255]);
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  assert.deepEqual(await pageColor(2), [0, 0, 255, 255]);

  console.log('[e2e] ✅ PV-03 文档查看器（Word、Excel、PowerPoint 六页与 PDF 双页）通过');

  console.log('[e2e] PV-03 端到端验收通过');
} finally {
  await close();
}
