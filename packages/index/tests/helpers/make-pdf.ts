/**
 * 测试用的最小 PDF 生成器（AI-13）。
 *
 * 为什么手写：测试不能依赖外部文件或联网下载，也不该把二进制 fixture 提交进仓库
 * （与 PV-03 的 OOXML 测试一样，现场构造）。这里生成的是**真实合法的 PDF**——
 * 带 xref 表、可被 pdf.js 解析、有真正的文字层——而不是随便一串 `%PDF` 开头的字节。
 *
 * 只支持 ASCII 文字：PDF 里嵌中文需要字体子集与 CMap，远超一个测试夹具该做的事。
 * 用拉丁词做检索足以验证「正文进了索引」；中文分词由 `segment` 自己的测试守着。
 */

/** 一页一段文字。 */
export function makePdf(pages: string[]): Buffer {
  const objects: string[] = [];
  const add = (body: string): number => {
    objects.push(body);
    return objects.length; // 对象编号从 1 开始
  };

  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds: number[] = [];
  const pagesId = objects.length + pages.length * 2 + 1; // 先算出 Pages 对象的编号

  for (const text of pages) {
    const escaped = text.replace(/[\\()]/g, '\\$&');
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const page = add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] ` +
        `/Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
    );
    pageIds.push(page);
  }

  const pagesObj = add(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  );
  if (pagesObj !== pagesId) throw new Error('Pages 对象编号与预期不符');
  const catalog = add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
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

/** 一个有页面但**没有文字层**的 PDF（模拟扫描件：页面里只有图形，没有 `Tj`）。 */
export function makeScannedPdf(pageCount = 2): Buffer {
  const blank = Array.from({ length: pageCount }, () => '');
  const pdf = makePdf(blank).toString('latin1');
  // 把每页的文字操作替换成画一个矩形：页面还在，文字没有。
  return Buffer.from(
    pdf.replace(/BT \/F1 12 Tf 72 720 Td \(\) Tj ET/g, '100 100 200 200 re f'),
    'latin1',
  );
}
