/**
 * Markdown 解析与保真序列化（ADR 0006）。
 *
 * 保真的来源不是「更好的 serializer」，而是**原文切片**：
 * - 解析时用 mdast 顶层节点的 `position.start.offset` / `end.offset` 记录每块范围；
 * - 块之间的缝隙（gap）也逐段记下来；
 * - 保存时把「未编辑块的原文」+「缝隙原文」+「编辑块的新序列化结果」重新拼起来。
 *
 * 因此「打开 → 不编辑 → 保存」必然逐字节不变：所有片段都来自原文。
 */

import type { Root, RootContent } from 'mdast';
import { mathToMarkdown } from 'mdast-util-math';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';

import { unescapeCalloutHead } from './callout';
import type { BlockEdit, BlockRange, BlockStatus, ParsedDocument, SerializeOptions } from './types';

const BOM = '\uFEFF';

/**
 * 解析器：remark-parse + remark-gfm + remark-math（ED-07）。
 * frontmatter 单独处理，不交给 remark。
 *
 * 序列化端不能直接 `.use(remarkMath)`，原因见下面 `serializer` 的注释。
 */
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

/**
 * 序列化器：只用于「编辑过的块」和「新建内容」。
 *
 * 注意：它的输出**不保证**与原文一致（ADR 0006 已实测 `remark-stringify` 自身也会漂移），
 * 所以绝不能让它碰到未编辑的块。`bullet: '-'` 等选项只是让新建内容的风格稳定。
 */
const serializer = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkStringify, {
    bullet: '-',
    emphasis: '*',
    strong: '*',
    fence: '`',
    listItemIndent: 'one',
    rule: '-',
    // 只要 `math` / `inlineMath` 的输出处理，不用 remark-math 默认的 unsafe 规则：
    // 默认规则会把正文里**每一个**孤立的 `$` 都转义成 `\$`（「价格 $5」变成「价格 \$5」），
    // 用户没动过的文字被悄悄改写。下面这条只在后面还跟着另一个 `$` 时才转义，
    // 也就是只有「会被误认成公式」的情形才动它；单个 `$` 原样输出。
    handlers: mathToMarkdown().handlers,
    unsafe: [{ character: '$', inConstruct: 'phrasing', after: '[^$]*\\$' }],
  });

/** 检测行尾风格：出现过 CRLF 就按 CRLF 处理。 */
export function detectEol(markdown: string): '\n' | '\r\n' {
  return markdown.includes('\r\n') ? '\r\n' : '\n';
}

/**
 * frontmatter 的范围。remark-frontmatter 会把 frontmatter 变成一个节点，
 * 但为了完全掌控原文，这里自己用正则界定 `---` 块，解析时把它整体当一个不透明块。
 */
interface FrontmatterSpan {
  start: number;
  end: number;
}

export function findFrontmatter(markdown: string): FrontmatterSpan | null {
  // 允许 BOM 之后紧接 ---；结束分隔符是 --- 或 ...，必须独占一行。
  const body = markdown.startsWith(BOM) ? markdown.slice(BOM.length) : markdown;
  const offset = markdown.startsWith(BOM) ? BOM.length : 0;

  const open = /^---[ \t]*(\r?\n)/.exec(body);
  if (!open) return null;

  const openEnd = offset + open[0].length;
  const rest = markdown.slice(openEnd);
  const closeRe = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m;
  const close = closeRe.exec(rest);
  if (!close) return null;

  return { start: offset, end: openEnd + close.index + close[0].length };
}

/**
 * 把 Markdown 解析成 mdast，同时记录顶层块范围与缝隙。
 *
 * frontmatter 不参与 mdast 解析（否则 remark 会把它当 setext 标题或段落），
 * 而是作为第 0 个不透明块保留，`type` 记为 `frontmatter`。
 */
export function parseMarkdown(markdown: string): ParsedDocument {
  const bom = markdown.startsWith(BOM);
  const eol = detectEol(markdown);
  const fm = findFrontmatter(markdown);

  // 把 frontmatter 区域替换成等长空白再做解析，这样 mdast 的 offset 仍然对得上原文。
  // 等长替换（用空格）能保持所有 offset 不变；换行保留，避免行结构变化。
  let parseSource = markdown;
  if (fm) {
    const head = markdown.slice(0, fm.start);
    const body = markdown.slice(fm.start, fm.end).replace(/[^\r\n]/g, ' ');
    parseSource = head + body + markdown.slice(fm.end);
  }

  const tree = parser.parse(parseSource) as Root;

  const blocks: BlockRange[] = [];

  if (fm) {
    blocks.push({
      index: 0,
      type: 'frontmatter',
      start: fm.start,
      end: fm.end,
      raw: markdown.slice(fm.start, fm.end),
    });
  }

  for (const node of tree.children as RootContent[]) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    blocks.push({
      index: blocks.length,
      type: node.type,
      start,
      end,
      raw: markdown.slice(start, end),
    });
  }

  // frontmatter 块被替换成空白后，mdast 里可能残留一个空段落（类型 paragraph 且内容为空）。
  // 它落在 frontmatter 范围内，去掉，避免多出一个空块。
  const filtered = fm
    ? blocks.filter(
        (block) =>
          block.type === 'frontmatter' ||
          !(block.start >= fm.start && block.end <= fm.end && block.raw.trim() === ''),
      )
    : blocks;

  // 重新编号，保证 index 连续。
  const normalized = filtered.map((block, index) => ({ ...block, index }));

  // 计算缝隙：块与块之间、首块之前、末块之后的原文。
  const gaps: string[] = [];
  let cursor = 0;
  for (const block of normalized) {
    gaps.push(markdown.slice(cursor, block.start));
    cursor = block.end;
  }
  gaps.push(markdown.slice(cursor));

  return { markdown, tree, blocks: normalized, gaps, bom, eol };
}

/**
 * 把一份 mdast 顶层节点序列化回 Markdown。这是唯一允许产生「新文本」的入口。
 * 只用于：编辑过的块、新建文件、导入/导出。
 */
export function stringifyNode(node: RootContent): string {
  const root: Root = { type: 'root', children: [node] };
  return unescapeCalloutHead(String(serializer.stringify(root))).replace(/\n$/, '');
}

/** 把一段独立的 Markdown 片段规范化（用于新建块）。 */
export function stringifyMarkdown(markdown: string): string {
  const tree = parser.parse(markdown) as Root;
  return unescapeCalloutHead(String(serializer.stringify(tree))).replace(/\n$/, '');
}

/**
 * 序列化整篇文档：未编辑块输出原文，编辑块输出新文本，缝隙原样保留。
 *
 * 这是 ED-01 的核心函数。`edits` 为空时，输出必须与输入逐字节相等。
 */
export function serializeDocument(doc: ParsedDocument, options: SerializeOptions = {}): string {
  const edits = new Map<number, string>();
  for (const edit of options.edits ?? []) {
    const block = doc.blocks[edit.index];
    if (!block) {
      throw new Error(`块序号越界：${edit.index}（共 ${doc.blocks.length} 块）`);
    }
    edits.set(edit.index, edit.markdown);
  }

  const removed = new Set(options.removed ?? []);
  for (const index of removed) {
    if (!doc.blocks[index]) {
      throw new Error(`要删除的块序号越界：${index}（共 ${doc.blocks.length} 块）`);
    }
  }

  // 找出第一个「保留下来的块」。它之前的所有缝隙都属于被删块的分隔，
  // 必须一起省略，否则删掉首块会在文档开头留下空行。
  let firstKept = -1;
  for (let i = 0; i < doc.blocks.length; i += 1) {
    if (!removed.has(i)) {
      firstKept = i;
      break;
    }
  }

  // 在某个保留块之后插入的新块（ED-07）。`after = -1` 表示插在所有正文块之前；
  // 文档有 frontmatter 时，它必须留在文件最前面，所以 -1 要落到 frontmatter 之后。
  const hasFrontmatter = doc.blocks[0]?.type === 'frontmatter';
  const insertedAfter = new Map<number, string[]>();
  for (const item of options.inserted ?? []) {
    const anchor = item.after === -1 && hasFrontmatter ? 0 : item.after;
    if (anchor >= doc.blocks.length) {
      throw new Error(`插入位置越界：${item.after}（共 ${doc.blocks.length} 块）`);
    }
    if (removed.has(anchor)) {
      throw new Error(`不能把新块插在已删除的块后面：${item.after}`);
    }
    const list = insertedAfter.get(anchor) ?? [];
    list.push(item.markdown);
    insertedAfter.set(anchor, list);
  }

  const parts: string[] = [];
  const blank = doc.eol + doc.eol;
  const asDocEol = (markdown: string): string => markdown.replace(/\r?\n/g, doc.eol);
  const newlines = (text: string): number => (text.match(/\n/g) ?? []).length;
  /** 接在 `text` 后面的新块，前面还要补几个换行才能空出一行。 */
  const separator = (text: string): string => {
    const trailing = /(?:\r?\n)*$/.exec(text)?.[0] ?? '';
    return doc.eol.repeat(Math.max(0, 2 - newlines(trailing)));
  };

  // 没有 frontmatter 时，-1 的插入块排在第一个保留块之前。
  if (!hasFrontmatter) {
    const head = insertedAfter.get(-1) ?? [];
    head.forEach((markdown, k) => {
      parts.push(asDocEol(markdown));
      if (k < head.length - 1 || firstKept !== -1) parts.push(blank);
    });
  }

  // 上一个输出的块后面是否接过新插入的块；是的话，它与下一块之间必须至少空一行。
  let afterInsert = false;
  for (let i = 0; i < doc.blocks.length; i += 1) {
    if (removed.has(i)) {
      // 被删除的块：连同它**前面**的缝隙一起省略，
      // 这样 `A\n\nB\n\nC` 删掉 B 会得到 `A\n\nC`，而不是多出一个空行。
      continue;
    }
    // 首块之前没有需要保留的分隔（`gaps[0]` 通常是空串），
    // 若它前面有被删的块，那些缝隙也已随删除一起丢弃。
    if (i !== firstKept) {
      let gap = doc.gaps[i] ?? '';
      // 原来的缝隙只够隔开两个原文块；中间插了新块后，新块与下一块之间也要有空行。
      if (afterInsert && newlines(gap) < 2) gap = blank;
      parts.push(gap);
    }
    afterInsert = false;
    const block = doc.blocks[i]!;
    parts.push(edits.get(i) ?? block.raw);
    for (const markdown of insertedAfter.get(i) ?? []) {
      parts.push(separator(parts[parts.length - 1] ?? ''), asDocEol(markdown));
      afterInsert = true;
    }
  }
  // 末块之后的缝隙始终保留（通常是结尾换行），即使末块本身被删。
  parts.push(doc.gaps[doc.blocks.length] ?? '');

  if (options.appended && options.appended.length > 0) {
    // 追加内容前先确保与末块之间有分隔；原文已有换行则保留，追加块各自以 eol 结尾。
    let tail = parts.join('');
    for (const piece of options.appended) {
      const normalized = piece.replace(/\r?\n/g, doc.eol);
      if (!tail.endsWith(doc.eol)) tail += doc.eol;
      if (!tail.endsWith(doc.eol + doc.eol)) tail += doc.eol;
      tail += normalized;
    }
    return doc.bom ? BOM + tail : tail;
  }

  const result = parts.join('');
  return doc.bom ? result : result.replace(BOM, '');
}

/** 列出每一块的编辑状态，供「变更清单」界面使用。 */
export function describeBlocks(doc: ParsedDocument, options: SerializeOptions = {}): BlockStatus[] {
  const editMap = new Map((options.edits ?? []).map((edit) => [edit.index, edit.markdown]));
  return doc.blocks.map((block) => {
    const edited = editMap.has(block.index);
    return {
      index: block.index,
      type: block.type,
      edited,
      text: edited ? (editMap.get(block.index) as string) : block.raw,
    };
  });
}

/** 计算一次保存的差异块序号，供「修改前显示变更清单」使用。 */
export function changedBlocks(doc: ParsedDocument, nextMarkdown: string): number[] {
  const next = parseMarkdown(nextMarkdown);
  const changed: number[] = [];
  const max = Math.max(doc.blocks.length, next.blocks.length);
  for (let i = 0; i < max; i += 1) {
    const before = doc.blocks[i]?.raw;
    const after = next.blocks[i]?.raw;
    if (before !== after) changed.push(i);
  }
  return changed;
}

/** 便捷：把 edits 转成 Map，避免调用方重复构造。 */
export function toEditMap(edits: readonly BlockEdit[]): Map<number, string> {
  return new Map(edits.map((edit) => [edit.index, edit.markdown]));
}
