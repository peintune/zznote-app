/**
 * @zznote/exporters — 各格式导出。
 *
 * EXP-01 交付 Markdown zip 与单文件 HTML；PDF 由主进程从 HTML `printToPDF` 生成。
 * EXP-02 追加 Word（自写 OOXML，不引 docx 库）与批量导出。
 */

export {
  exportNotes,
  convertWikiLinks,
  parseForExport,
  splitByCode,
  guessMime,
  toBase64,
  DEFAULT_LINK_OPTIONS,
} from './engine';
export type {
  ExportAttachment,
  ExportFormat,
  ExportNote,
  ExportRequest,
  ExportResult,
  LinkOptions,
} from './engine';

export { renderHtmlDocument, escapeHtml, splitWidth, stripWikiLink } from './html';
export type { HtmlOptions, HtmlRenderResult } from './html';

export { escapeXml, markdownToDocx } from './docx';
export { markdownToPptx } from './pptx';
export type { DocxNote, DocxResult } from './docx';
export { contentTypes, documentRels, rootRels, stylesXml } from './docx-package';

export { buildZip, crc32, normalizePath, toDosDateTime } from './zip';
export type { ZipEntry } from './zip';

/** 包名常量（`tests/workspace.test.ts` 用它验证 workspace 链接）。 */
export const PACKAGE_NAME = '@zznote/exporters' as const;
