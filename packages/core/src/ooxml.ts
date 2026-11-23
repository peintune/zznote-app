/**
 * OOXML 文本抽取（PV-03，后下沉到 core 供 IMP-02 与索引复用）。
 *
 * 为什么在 `core` 而不是 `preview`：三处都要用同一份解析——
 * ① 查看器（preview 的 renderer 组件）② 导入器（IMP-02 把 docx 转 Markdown）
 * ③ 索引（`extractText` 让 docx/xlsx/pptx 可检索）。
 * 其中 ②③ 不允许依赖 `preview`（依赖方向规则），而 `core` 是它们共同的上游。
 *
 * docx / xlsx / pptx 都是 zip + XML，抽取正文只需要「找对 XML、读对标签」。
 * 手写而不是用 mammoth/SheetJS 的理由见 ADR 0025——核心理由是这三个格式的
 * **正文抽取**只需要很小一部分规范，而完整渲染（样式、图表、公式）远超本卡范围。
 *
 * 所有函数都是纯函数：输入字节，输出结构。不碰 DOM，因此在 Node 侧可单测。
 */

import { findFile, filesUnder, unzip, type ZipFile } from './ooxml-zip';

/** 抽取结果。 */
export interface ExtractedText {
  /** 纯文本（保留段落/工作表/幻灯片之间的换行）。 */
  text: string;
  /** 段落数或行数，用于界面提示。 */
  blocks: number;
  /** 非致命问题。 */
  warnings: string[];
}

/** 一个段落（含层级信息）。 */
export interface DocxParagraph {
  text: string;
  /** 标题层级；`0` 表示正文。 */
  heading: number;
  /** 是否列表项。 */
  list: boolean;
}

/** docx 的结构化抽取结果。 */
export interface DocxDocument {
  paragraphs: DocxParagraph[];
  warnings: string[];
}

/** 从字节里解码 XML 文本。 */
function decodeXml(data: Uint8Array): string {
  return new TextDecoder('utf-8').decode(data);
}

/**
 * 去掉 XML 标签，保留文本。
 *
 * 不用正则一把梭：需要处理自闭合标签、CDATA、注释。这三个格式里 CDATA 很少见，
 * 但注释（`<!-- -->`）在 `word/document.xml` 里确实存在，不去掉会混进正文。
 */
export function stripTags(xml: string): string {
  return xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '');
}

/** 反转义 XML 实体（只处理最常见的几个）。 */
export function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_whole, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

/** 抽 docx。 */
export function extractDocx(
  data: Uint8Array,
): ExtractedText & { paragraphs: DocxParagraph[]; document: DocxDocument } {
  const { files, warnings } = unzip(data);
  const main = findFile(files, 'word/document.xml');
  if (!main) {
    throw new Error('docx 里找不到 word/document.xml');
  }

  const document = parseDocxXml(decodeXml(main.data));
  const text = document.paragraphs.map((paragraph) => paragraph.text).join('\n');

  return {
    text,
    blocks: document.paragraphs.length,
    warnings: [...warnings, ...document.warnings],
    // `paragraphs` 同时平铺在顶层：主进程按顶层字段判断文档类型，
    // 藏在 `document` 里会导致结构化载荷丢失（E2E 抓到的）。
    paragraphs: document.paragraphs,
    document,
  };
}

/**
 * 解析 `word/document.xml`。
 *
 * 只关心段落（`w:p`）与段落样式（`w:pStyle` 的 heading 级别）。
 * 表格里的文字也在 `w:p` 里，因此会被自然收集到——不需要单独处理表格，
 * 代价是丢失行列结构（正文抽取不需要）。
 */
export function parseDocxXml(xml: string): DocxDocument {
  const warnings: string[] = [];
  const paragraphs: DocxParagraph[] = [];

  // 按 `<w:p` 切段。用 `<w:p ` 或 `<w:p>` 匹配，避免误伤 `<w:pPr>`。
  const chunks = xml.split(/<w:p[ >]/).slice(1);

  for (const chunk of chunks) {
    // 段落内容只在 `w:t` 里（`w:t` = text run）。
    const runs = [...chunk.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((match) =>
      decodeEntities(match[1] ?? ''),
    );
    const text = runs.join('').trim();
    if (text === '') continue;

    // 样式：`<w:pStyle w:val="Heading1"/>` → heading 1。
    const styleMatch = /<w:pStyle[^>]*w:val="([^"]+)"/.exec(chunk);
    const style = styleMatch?.[1] ?? '';
    const headingMatch = /^Heading(\d)$/i.exec(style);
    const heading = headingMatch ? Math.min(6, Number(headingMatch[1])) : 0;

    // 列表：`numPr` 可能写成 `<w:numPr>` 或自闭合 `<w:numPr/>`，两种都要认。
    const list = /<w:numPr[\s/>]/.test(chunk);

    paragraphs.push({ text, heading, list });
  }

  if (paragraphs.length === 0) {
    warnings.push('docx 里没有可读的段落文本');
  }

  return { paragraphs, warnings };
}

/** 抽 xlsx：按工作表输出 CSV 风格文本。 */
export function extractXlsx(data: Uint8Array): ExtractedText & { sheets: XlsxSheet[] } {
  const { files, warnings } = unzip(data);
  const workbook = findFile(files, 'xl/workbook.xml');
  if (!workbook) {
    throw new Error('xlsx 里找不到 xl/workbook.xml');
  }

  const sheets = parseXlsx(files, decodeXml(workbook.data));
  const text = sheets
    .map((sheet) => {
      if (sheet.rows.length === 0) return '';
      // 每个工作表前加名字，让抽取出的文本能看出结构。
      const body = sheet.rows.map((row) => row.join('\t')).join('\n');
      return `## ${sheet.name}\n${body}`;
    })
    .filter((section) => section !== '')
    .join('\n\n');

  return {
    text,
    blocks: sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0),
    warnings: [...warnings, ...(sheets.length === 0 ? ['xlsx 里没有可读的工作表'] : [])],
    sheets,
  };
}

/** 一个工作表。 */
export interface XlsxSheet {
  name: string;
  /** 行 × 列 的纯文本单元格。 */
  rows: string[][];
}

/**
 * 解析 xlsx。
 *
 * 结构：`xl/workbook.xml` 给出工作表名与 `r:id`，
 * `xl/_rels/workbook.xml.rels` 把 `r:id` 映射到 `worksheets/sheetN.xml`。
 * 共享字符串在 `xl/sharedStrings.xml`，单元格用 `t="s"` 引用其下标。
 *
 * 只读值不读公式、不读样式——正文抽取不需要。
 */
export function parseXlsx(files: readonly ZipFile[], workbookXml: string): XlsxSheet[] {
  // 共享字符串。
  const shared = findFile(files, 'xl/sharedStrings.xml');
  const sharedStrings: string[] = [];
  if (shared) {
    const xml = decodeXml(shared.data);
    for (const match of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      // `si` 里可能有多个 `t`（富文本分片），拼起来。
      const parts = [...(match[1] ?? '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((item) =>
        decodeEntities(item[1] ?? ''),
      );
      sharedStrings.push(parts.join(''));
    }
  }

  // `r:id` → 文件路径。
  const rels = new Map<string, string>();
  const relsFile = findFile(files, 'xl/_rels/workbook.xml.rels');
  if (relsFile) {
    const xml = decodeXml(relsFile.data);
    for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /Id="([^"]+)"/.exec(match[0])?.[1];
      const target = /Target="([^"]+)"/.exec(match[0])?.[1];
      if (id && target) {
        // Target 可能是 `worksheets/sheet1.xml` 或 `/xl/worksheets/sheet1.xml`。
        rels.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
      }
    }
  }

  const sheets: XlsxSheet[] = [];

  for (const match of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = decodeEntities(/name="([^"]*)"/.exec(match[0])?.[1] ?? '未命名');
    const relId = /r:id="([^"]+)"/.exec(match[0])?.[1];

    // 没有 r:id 时按顺序猜 `sheetN.xml`。
    const path =
      (relId ? rels.get(relId) : undefined) ?? `xl/worksheets/sheet${sheets.length + 1}.xml`;
    const sheetFile = findFile(files, path) ?? filesUnder(files, 'xl/worksheets/')[sheets.length];
    if (!sheetFile) continue;

    const rows = parseSheetXml(decodeXml(sheetFile.data), sharedStrings);
    sheets.push({ name, rows });
  }

  return sheets;
}

/** 解析单个工作表 XML。 */
export function parseSheetXml(xml: string, sharedStrings: readonly string[]): string[][] {
  const rows: string[][] = [];

  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];

    for (const cellMatch of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? '';

      // 列号 `r="C5"` 里的字母 → 下标，用于在稀疏表里占位。
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const columnIndex = ref ? columnToIndex(ref) : cells.length;

      let value: string;
      if (type === 's') {
        const index = Number(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '-1');
        value = sharedStrings[index] ?? '';
      } else if (type === 'inlineStr') {
        const parts = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((item) =>
          decodeEntities(item[1] ?? ''),
        );
        value = parts.join('');
      } else {
        value = decodeEntities(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
      }

      // 稀疏表：中间空列补空字符串。
      while (cells.length < columnIndex) cells.push('');
      cells[columnIndex] = value;
    }

    // 完全空白的行跳过（Excel 常见大量空行）。
    if (cells.some((cell) => cell.trim() !== '')) rows.push(cells);
  }

  return rows;
}

/** `A` → 0，`AB` → 27。 */
export function columnToIndex(ref: string): number {
  let index = 0;
  for (const char of ref) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

/** 抽 pptx：按幻灯片输出文本。 */
export function extractPptx(
  data: Uint8Array,
): ExtractedText & { slides: string[][]; thumbnail?: Uint8Array } {
  const { files, warnings } = unzip(data);

  const slideFiles = filesUnder(files, 'ppt/slides/slide')
    .filter((file) => /slide\d+\.xml$/i.test(file.path))
    // 按数字排序，否则 `slide10` 会排在 `slide2` 前面。
    .sort((a, b) => slideNumber(a.path) - slideNumber(b.path));

  if (slideFiles.length === 0) {
    throw new Error('pptx 里找不到幻灯片');
  }

  const slides = slideFiles.map((file) => {
    const xml = decodeXml(file.data);
    const paragraphs = [...xml.matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)];
    if (!paragraphs.length)
      return slideTextRuns(xml)
        .map((text) => text.trim())
        .filter(Boolean);
    return paragraphs
      .map((paragraph) =>
        slideTextRuns(paragraph[1] ?? '')
          .join('')
          .trim(),
      )
      .filter(Boolean);
  });

  const text = slides
    .map((parts, index) => `## 幻灯片 ${index + 1}\n${parts.join('\n')}`)
    .join('\n\n');

  const thumbnail =
    findFile(files, 'docProps/thumbnail.jpeg') ?? findFile(files, 'docProps/thumbnail.png');
  return {
    text,
    blocks: slides.length,
    warnings,
    slides,
    ...(thumbnail && thumbnail.data.length <= 512 * 1024 ? { thumbnail: thumbnail.data } : {}),
  };
}

function slideTextRuns(xml: string): string[] {
  return [...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br(?:\s[^>]*)?\/>/g)].map(
    (match) => (match[1] === undefined ? '\n' : decodeEntities(match[1])),
  );
}

/** 从 `ppt/slides/slide12.xml` 取 12。 */
function slideNumber(path: string): number {
  return Number(/slide(\d+)\.xml$/i.exec(path)?.[1] ?? '0');
}

/** 按扩展名分派抽取。 */
export function extractByExtension(extension: string, data: Uint8Array): ExtractedText {
  switch (extension.replace(/^\./, '').toLowerCase()) {
    case 'docx':
      return extractDocx(data);
    case 'xlsx':
      return extractXlsx(data);
    case 'pptx':
      return extractPptx(data);
    default:
      throw new Error(`不支持的文档类型：${extension}`);
  }
}
