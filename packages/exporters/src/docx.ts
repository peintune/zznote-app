/**
 * Markdown → Word（.docx）导出（EXP-02）。
 *
 * 不引 `docx` 库的原因，与 EXP-01 手写 zip、PV-03 自研 OOXML 解析同一个脉络：
 *
 * - **我们只需要渲染一小片 OOXML**：段落、标题（`Heading1`…`Heading4`）、
 *   粗体/斜体/删除线/行内代码、列表、引用、代码块、表格、图片、链接。
 *   `.docx` 就是一个 zip，里面 `word/document.xml` 是 WordprocessingML。
 *   这些元素写出来大约 300 行，比引一个库再解释它为什么带 40 个传递依赖省事。
 * - 生成端比解析端简单得多：不需要处理 Word 的历史包袱（`w:compat`、
 *   样式继承、分节），只要 Word 能打开且结构正确即可。
 *
 * 已知取舍（都在 STATUS 的遗留里）：
 * - **不生成 `styles.xml` 目录样式**：标题用内置样式名 `Heading1`…`Heading4`，
 *   Word 会用自己的默认主题渲染。想要自定义排版时替换 `styles.xml` 即可。
 * - **图片只支持已传入的附件**：`media/` 里的文件名按出现顺序编号，
 *   `document.xml` 用 `r:embed` 引用；拿不到字节的图片降级成文字说明。
 * - **表格只做 GFM 表**：不做跨行跨列、不做单元格合并（mdast 也没有这些信息）。
 */

import type { Code, List, PhrasingContent, RootContent, Table } from 'mdast';

import { contentTypes, documentRels, rootRels, stylesXml } from './docx-package';

export { escapeXml } from './docx-escape';
import { parseForExport } from './parse';
import {
  monoRun,
  paragraphXml,
  runsFromPhrasing,
  textRun,
  type InlineContext,
} from './docx-inline';
import { buildZip, type ZipEntry } from './zip';

/** 一篇文章的导出输入。 */
export interface DocxNote {
  /** 用作文档标题（不写进正文）。 */
  title: string;
  /** Markdown 原文。 */
  markdown: string;
  /** 这篇笔记能用的图片字节，键是 mdast 里的 `url`（已去宽度后缀）。 */
  images: Map<string, { data: Uint8Array; ext: string }>;
}

/** 生成结果。 */
export interface DocxResult {
  data: Uint8Array;
  warnings: string[];
  /** 真正内联进去的图片数。 */
  inlineImages: number;
}

/** 渲染上下文（与 `docx-inline.ts` 共用同一份形状）。 */
type DocxContext = InlineContext;

/**
 * 把 Markdown 转成 docx 字节。
 *
 * 注意 `DocxNote.title` 只用于文件名与元数据，**不写进正文**：
 * 用户的笔记第一行通常已经是标题，再插一个会让导出件开头重复。
 */
export function markdownToDocx(note: DocxNote): DocxResult {
  const context: DocxContext = {
    nextImageId: 100,
    relationships: [],
    media: [],
    images: note.images,
    warnings: [],
    inlineImages: 0,
    seen: new Map(),
  };

  const { children } = parseForExport(note.markdown);
  const body = children.flatMap((node) => renderBlock(node, context)).join('');

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body>
</w:document>`;

  const entries: ZipEntry[] = [
    entry('[Content_Types].xml', contentTypes(context.media.map((item) => item.path))),
    entry('_rels/.rels', rootRels()),
    entry('word/document.xml', document),
    entry('word/_rels/document.xml.rels', documentRels(context.relationships)),
    entry('word/styles.xml', stylesXml()),
    ...context.media,
  ];

  return {
    data: buildZip(entries),
    warnings: context.warnings,
    inlineImages: context.inlineImages,
  };
}

function entry(path: string, content: string): ZipEntry {
  return { path, data: new TextEncoder().encode(content) };
}

/** 渲染一个块级节点。 */
function renderBlock(node: RootContent, ctx: DocxContext): string[] {
  switch (node.type) {
    case 'heading':
      return [
        paragraphXml(runsFromPhrasing(node.children, ctx), `Heading${Math.min(node.depth, 4)}`),
      ];

    case 'paragraph':
      return [paragraphXml(runsFromPhrasing(node.children, ctx))];

    case 'blockquote':
      // 引用：整块加左缩进 + 斜体，不生成边框（Word 的 `pBdr` 在跨段时不连贯）。
      return node.children.flatMap((child) => indentParagraphs(renderBlock(child, ctx), 720));

    case 'list':
      return renderList(node, ctx, 0);

    case 'code':
      return renderCodeBlock(node);

    case 'thematicBreak':
      return [
        paragraphXml(
          '',
          undefined,
          '<w:pBdr><w:bottom w:val="single" w:sz="6" w:color="CCCCCC"/></w:pBdr>',
        ),
      ];

    case 'table':
      return renderTable(node, ctx);

    case 'html':
      // 裸 HTML 不转格式，按普通段落保住文字（与 HTML 导出器的取舍一致）。
      return [paragraphXml(textRun(node.value))];

    case 'yaml':
      // frontmatter 不进正文：导出件是给人看的，YAML 只是元数据。
      return [];

    case 'definition':
      return [];

    default: {
      // 未知块：能拿到段落就渲染成段落，否则跳过（并留一条警告）。
      const nested = (node as { children?: PhrasingContent[] }).children;
      if (Array.isArray(nested)) {
        return [paragraphXml(runsFromPhrasing(nested, ctx))];
      }
      ctx.warnings.push(`已跳过不支持的块：${node.type}`);
      return [];
    }
  }
}

/**
 * 给一批段落的 `pPr` 注入左缩进。
 *
 * 不能用 `xml.replace('<w:pPr>', ...)`：段落没有 pPr 时（绝大多数正文段落）
 * 替换不会命中，缩进就静默丢失，列表和引用会全部平铺——单测抓到过。
 * 这里直接在 `<w:p>` 后面插入，不依赖原来有没有 pPr。
 */
function indentParagraphs(xmls: string[], indent: number): string[] {
  const ind = `<w:ind w:left="${indent}"/>`;
  return xmls.map((xml) => {
    if (xml.startsWith('<w:p>')) return xml.replace('<w:p>', `<w:p><w:pPr>${ind}</w:pPr>`);
    if (xml.startsWith('<w:p ')) {
      const end = xml.indexOf('>');
      return `${xml.slice(0, end + 1)}<w:pPr>${ind}</w:pPr>${xml.slice(end + 1)}`;
    }
    return xml;
  });
}

/** 列表：`numPr` 需要 `numbering.xml`，这里改用缩进 + 前缀字符，避免再生成一份编号定义。 */
function renderList(node: List, ctx: DocxContext, depth: number): string[] {
  const out: string[] = [];
  let index = node.start ?? 1;

  for (const item of node.children) {
    const marker = node.ordered ? `${index}.` : '•';
    const indent = 360 + depth * 360;
    let first = true;

    for (const child of item.children) {
      if (child.type === 'paragraph') {
        // 缩进必须在这里直接给 `pPr`：事后用字符串替换 `<w:pPr>` 在
        // 「段落本来没有 pPr」时不会命中，整个列表会平铺（单测抓到的）。
        out.push(
          paragraphXml(
            runsFromPhrasing(prefixed(child.children, marker, first), ctx),
            undefined,
            `<w:ind w:left="${indent}"/>`,
          ),
        );
      } else {
        out.push(...indentParagraphs(renderBlock(child, ctx), indent));
      }
      first = false;
    }
    index += 1;
  }
  return out;
}

/** 给列表项的第一段加 marker 前缀（有序显示编号，无序显示 •）。 */
function prefixed(
  children: readonly PhrasingContent[],
  marker: string,
  first: boolean,
): PhrasingContent[] {
  if (!first) return [...children];
  const prefix: PhrasingContent = { type: 'text', value: `${marker} ` };
  return [prefix, ...children];
}

/** 代码块：等宽字体 + 浅底。 */
function renderCodeBlock(node: Code): string[] {
  const lines = node.value.split('\n');
  return lines.map((line) => paragraphXml(monoRun(line), 'CodeBlock'));
}

/** 表格：GFM 表 → `w:tbl`，首行加粗，细边框。 */
function renderTable(node: Table, ctx: DocxContext): string[] {
  const rows = node.children.map((row) => {
    const isHeader = node.children.indexOf(row) === 0;
    const cells = row.children.map(
      (cell) =>
        `<w:tc><w:tcPr><w:tcBorders>${BORDER}</w:tcBorders></w:tcPr>${paragraphXml(
          runsFromPhrasing(cell.children, ctx, isHeader),
        )}</w:tc>`,
    );
    return `<w:tr>${cells.join('')}</w:tr>`;
  });

  return [
    `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${BORDER}</w:tblBorders></w:tblPr>${rows.join('')}</w:tbl>`,
    // 表格后面补一个空段落：Word 要求 `w:tbl` 后面不能直接跟 `w:sectPr`。
    paragraphXml(''),
  ];
}

const BORDER =
  '<w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:color="BFBFBF"/>';

/** 渲染行内内容为若干 `w:r`。 */
