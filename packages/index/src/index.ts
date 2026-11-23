/**
 * @zznote/index — SQLite/FTS5 索引（IDX-01）。
 * 纯 Node：Electron 索引 worker、MCP 进程与评测脚本共用，不依赖 Electron。
 */
export const PACKAGE_NAME = '@zznote/index' as const;

export * from './stopwords';
export * from './segment';
export * from './chunk';
export * from './schema';
export * from './store';
export * from './scope';
export * from './result';
export * from './mentions';
export * from './backlinks';
// 相关笔记的候选集查询（AI-07）：按标签与正文词把候选缩到几十条，
// 打分交给 packages/ai 的 findRelated（纯函数）。
export * from './related';
export * from './related-notes';
export * from './tag-migration';
export * from './pdf-text';
export * from './indexer';
export { extractPdfText } from './pdf-text';
