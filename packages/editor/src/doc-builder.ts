/**
 * Markdown ↔ Tiptap 文档的便捷入口（UI-07）。
 *
 * 这两个函数原来写在 `NoteEditor.vue` 里，但它们**不依赖任何界面状态**——
 * 只是「解析 Markdown → 映射成 Tiptap doc」这一条纯转换。放进 editor 包的好处：
 * - 组件瘦身（那个文件已经接近 300 行上限）；
 * - 其他调用方（未来的导出预览、MCP 渲染）能直接复用，不必各自写一遍；
 * - 可以在 Node 环境里单测，不需要起 Electron。
 */

import { mdastToDoc } from './mapping';
import { parseMarkdown } from './markdown';
import type { TiptapDoc } from './mapping-types';

/** 空文档 JSON（刚建的新笔记用）。 */
export function emptyDoc(): TiptapDoc {
  return { type: 'doc', content: [{ type: 'paragraph' }] };
}

/**
 * 从 Markdown 建 Tiptap 初始文档。
 *
 * `blocks` 要一起传给 `mdastToDoc`：它是保真管线（`EditorSession`）用来
 * 记住「每个块的原文切片」的，缺了它后续 `toMarkdown` 就无法保留未编辑块的原样。
 */
export function docFromMarkdown(markdown: string): TiptapDoc {
  const parsed = parseMarkdown(markdown);
  const mapped = mdastToDoc(parsed.tree.children, { blocks: parsed.blocks });
  // 空文件、只有空行、只有 frontmatter 的文件映射出来没有任何块，但 `doc` 至少要一个块，
  // 否则 Tiptap 认为内容无效并丢弃。补一个空段落，它不对应任何原文块，不会被写回。
  if (mapped.doc.content.length === 0) return emptyDoc();
  return mapped.doc;
}
