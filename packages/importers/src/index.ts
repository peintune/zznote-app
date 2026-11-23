/**
 * @zznote/importers — 各来源导入器。
 *
 * IMP-01 交付框架与 `markdown` 参考实现；IMP-02~06 在此基础上加格式转换。
 * 接口设计见 `types.ts` 顶部注释，安全规则见 `safety.ts`。
 */

export {
  checkBatchLimits,
  checkRelativePath,
  LIMITS,
  resolveConflict,
  sanitizeFileName,
  splitPath,
  suggestTargetDir,
  summarize,
  withImportMeta,
} from './safety';
export type { SafetyCheck } from './safety';

import { registerImporter } from './engine';
import { docxImporter } from './docx-importer';
import { htmlImporter } from './html-importer';
import { enexImporter } from './enex-importer';
import { markdownImporter } from './markdown-importer';
import { notionImporter } from './notion-importer';
import { yuqueImporter } from './yuque-importer';
import { obsidianImporter } from './obsidian-importer';
import { pdfImporter } from './pdf-importer';
import { tnoteImporter } from './tnote-importer';

export {
  applyConflictPolicy,
  createTargetFs,
  executeImport,
  getImporter,
  listImporters,
  registerImporter,
  resetRegistry,
} from './engine';
export type { ExecuteOptions } from './engine';

export { createDirectorySource, walkSource } from './directory-source';

export { buildPlan, markdownImporter } from './markdown-importer';
export { enexImporter } from './enex-importer';
export {
  EnexError,
  enmlToMarkdown,
  isEnexFile,
  parseEnex,
  parseEnexNote,
  parseEnexTime,
  renderEnexNote,
} from './enex';
export type { EnexNote, EnexResource } from './enex';
export { enexToPlanItems } from './enex-scan';
export {
  assembleLakebook,
  LakebookError,
  parseLakeDoc,
  parseMetaJson,
  parseTocYml,
  readLakebookArchive,
  untar,
} from './lakebook';
export type { Lakebook, LakeDoc, TarEntry, TocEntry } from './lakebook';
export { buildTocPaths, yuqueImporter } from './yuque-importer';
export { notionImporter } from './notion-importer';
export {
  csvToTable,
  decodeLinkTarget,
  hasUuidSuffix,
  parseCsvLine,
  rewriteNotionLinks,
  stripUuid,
  stripUuidPath,
} from './notion-format';
export { convertHtml, htmlImporter } from './html-importer';
export * from './clip';
export { docxImporter, docxToMarkdown, paragraphToLines } from './docx-importer';
export { pdfImporter, pdfPlaceholder } from './pdf-importer';
export { normalizeAttachmentDir, obsidianImporter, readObsidianConfig } from './obsidian-importer';
export type { ObsidianConfig } from './obsidian-importer';

// IMP-03：旧版 `.tnote` 迁移。转换器在 `tnote/` 下按「解析 / 块级 / 行内 / 附件」拆开。
export { setTnoteFetcher, tnoteImporter } from './tnote-importer';
export type { AssetFetcher } from './tnote/assets';
export { assetFileName, extOf, parseDataUrl, resolveAsset } from './tnote/assets';
export { renderTnote, wrapFence } from './tnote/blocks';
export type { RenderOptions, RenderResult } from './tnote/blocks';
export { escapeBlockStart, escapeText, renderInline } from './tnote/inline';
export { parseTnote, TnoteParseError } from './tnote/parse';
export type {
  ResolvedAsset,
  TnoteAssetRef,
  TnoteDoc,
  TnoteNode,
  TnoteParseResult,
} from './tnote/types';

// HTML 转换拆成 tokenizer 与序列化器两个文件（各自在 400 行内），对外统一导出。
export { htmlTitle, htmlToMarkdown, rewriteLocalImages } from './html-markdown';
export { publicPageText } from './public-page-text';
export { decodeEntities, parseHtml } from './html-parse';
export type { HtmlNode } from './html-parse';

/**
 * 注册全部内置导入器。
 *
 * 集中在一个函数里而不是各模块的副作用：注册顺序决定界面里的展示顺序，
 * 而「谁先注册」是产品决策，应该在能一眼看到全局的地方写。
 *
 * `tnote` 排最后：它是**一次性迁移**（老用户装新版第一件事），
 * 和日常的「导入 Markdown / Word」不是同一类操作，放前面会干扰新用户。
 */
export function registerBuiltinImporters(): void {
  registerImporter(markdownImporter);
  registerImporter(obsidianImporter);
  registerImporter(notionImporter);
  registerImporter(yuqueImporter);
  registerImporter(enexImporter);
  registerImporter(htmlImporter);
  registerImporter(docxImporter);
  registerImporter(pdfImporter);
  registerImporter(tnoteImporter);
}

export type {
  ConflictPolicy,
  ImportContext,
  ImportEvent,
  ImportInput,
  ImportPlan,
  ImportReport,
  ImportResultItem,
  Importer,
  ItemStatus,
  PlanItem,
  SourceEntry,
  SourceFs,
  TargetFs,
} from './types';

/** 包名常量（`tests/workspace.test.ts` 用它验证 workspace 链接）。 */
export const PACKAGE_NAME = '@zznote/importers' as const;
