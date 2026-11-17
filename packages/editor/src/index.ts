/**
 * @zznote/editor — 编辑器核心与 Markdown 往返（ED-01）。
 *
 * 交付三块：
 * 1. **保真管线**（`markdown.ts`）：remark 解析 + `sourceRange` 原文切片，见 ADR 0006。
 * 2. **双向映射**（`mapping.ts` 正向 / `mapping-reverse.ts` 反向）：mdast ↔ Tiptap JSON。
 * 3. **编辑会话**（`session.ts`）：块身份追踪 + 保真保存。
 *
 * 扩展清单在 `extensions.ts`，全部 Tiptap 3.34.0 官方 MIT 包（ADR 0007），不含任何 Pro 依赖。
 */

export {
  changedBlocks,
  describeBlocks,
  detectEol,
  findFrontmatter,
  parseMarkdown,
  serializeDocument,
  stringifyMarkdown,
  stringifyNode,
  toEditMap,
} from './markdown';

export type {
  BlockEdit,
  BlockInsert,
  BlockRange,
  BlockStatus,
  ParsedDocument,
  SerializeOptions,
  TopLevelNode,
} from './types';

export { mdastToDoc, mdastToTiptap } from './mapping';
export { docFromMarkdown, emptyDoc } from './doc-builder';
export { tiptapDocToMdast, tiptapToMdast } from './mapping-reverse';

export type { MapOptions, MappedDoc, TiptapDoc, TiptapMark, TiptapNode } from './mapping-types';

export { nodeFromTiptap } from './mapping-node';

export { alignBlocks, EditorSession, lcsMatch } from './session';
export type { BlockAlignment, EditorSessionOptions, EditorSessionState } from './session';

export { createEditorExtensions, SUPPORTED_BLOCK_TYPES } from './extensions';
export type { EditorExtensionsOptions, MathClickInfo, SupportedBlockType } from './extensions';

export { COMMANDS, filterCommands, groupCommands, GROUP_LABELS } from './commands';

// ED-05：双链联想的候选排序与 `[[` 查询解析。纯字符串逻辑，renderer 直接用它过滤本地候选。
export { parseWikiQuery, splitWikiLink, suggest } from './suggest';
export type { SuggestItem, SuggestOptions } from './suggest';
export type { CommandContext, CommandGroup, CommandRunner, EditorCommand } from './commands';

export const PACKAGE_NAME = '@zznote/editor' as const;
