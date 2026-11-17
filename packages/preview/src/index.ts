/**
 * @zznote/preview — 多文件类型预览的纯逻辑层。
 *
 * - HTML 安全预览（PV-02）：清洗策略、资源改写、CSP 注入；
 * - OOXML 文本抽取（PV-03，实现已下沉到 `@zznote/core`，这里重新导出）。
 *
 * 查看器组件在 renderer 侧——「渲染」必须在浏览器环境，
 * 而「安全策略」放在这里可以单测。
 *
 * 为什么 OOXML 解析不在本包：导入器（IMP-02）与索引（`extractText`）也要用同一份，
 * 而它们按依赖方向规则不能依赖 `preview`。`core` 是三者的共同上游。
 */

export {
  SANITIZE_CONFIG,
  buildSafeDocument,
  injectCsp,
  isRelativeUrl,
  isRemoteUrl,
  resolveWithinBase,
  rewriteResources,
} from './html';
export type { PreviewPolicy, RewriteResult } from './html';

// 重新导出 core 的 OOXML 能力，保持 preview 对 renderer 的 API 不变。
export {
  columnToIndex,
  decodeEntities,
  extractByExtension,
  extractDocx,
  extractPptx,
  extractXlsx,
  filesUnder,
  findFile,
  parseDocxXml,
  parseSheetXml,
  parseXlsx,
  stripTags,
  unzip,
} from '@zznote/core';
export type {
  DocxDocument,
  DocxParagraph,
  ExtractedText,
  UnzipResult,
  XlsxSheet,
  ZipFile,
} from '@zznote/core';

/**
 * 包名常量。
 *
 * 保留它是因为 `tests/workspace.test.ts` 用它验证「每个包都能被解析」——
 * 一个真实的 import 比读 package.json 更能证明 workspace 链接正常。
 */
export const PACKAGE_NAME = '@zznote/preview' as const;
