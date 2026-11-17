/**
 * Markdown → mdast 解析器（EXP-01，EXP-02 起独立成文件）。
 *
 * 抽出来的原因：`docx.ts` 也要解析 Markdown，而它如果从 `engine.ts` 取
 * `parseForExport` 就会形成 `docx ↔ engine` 的循环依赖（两者互相 import，
 * dependency-cruiser 会拦）。解析器本来就不该属于任何一个「渲染器」。
 *
 * `exporters` 不能依赖 `editor`（依赖方向规则），所以这里自己装配一份 `unified`。
 * 插件组合与 `editor` 的 `parseMarkdown` 一致（`remark-parse` + `remark-gfm`），
 * 解析结果因此可预期。
 */

import type { RootContent } from 'mdast';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

// 加 `remark-frontmatter`：否则 `---\ntitle: x\n---` 会被解析成「分割线 + setext 标题」，
// frontmatter 就原样渲染进正文了（导出件里出现 `title: x` 这种大标题很难看）。
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkFrontmatter, ['yaml']);

/** 解析成 mdast 树。 */
export function parseForExport(markdown: string): { children: RootContent[] } {
  const tree = parser.parse(markdown);
  return { children: tree.children as RootContent[] };
}
