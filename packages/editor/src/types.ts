/**
 * ED-01 Markdown 保真管线的公共类型。
 *
 * 设计依据：ADR 0006（remark + 原文切片，不用 @tiptap/markdown）。
 * 核心不变式：**未编辑的块永远不经过 serializer**，直接 `md.slice(start, end)` 输出原文。
 */

import type { Root, RootContent } from 'mdast';

/** 一个顶层块在原文中的位置，以及它的身份。 */
export interface BlockRange {
  /** 块在文档中的序号，从 0 开始。用作块身份（`blockId`）。 */
  index: number;
  /** 顶层块类型，来自 mdast，例如 `paragraph` / `heading` / `list`。 */
  type: string;
  /** `md.slice(start, end)` 就是这一块的原文。 */
  start: number;
  end: number;
  /** 原文切片本身，解析时缓存，避免重复 slice。 */
  raw: string;
}

/** 解析结果：原文、mdast、块表，以及块之间的分隔文本。 */
export interface ParsedDocument {
  /** 原始 Markdown，一字节不改。 */
  markdown: string;
  /** remark 解析出的 mdast 根节点。 */
  tree: Root;
  /** 顶层块的位置与身份，按 `index` 升序。 */
  blocks: BlockRange[];
  /**
   * 块与块之间的「缝隙」文本（含前后空白与换行）。
   * `gaps[i]` 是第 i 块**之后**、第 i+1 块**之前**的文本；
   * `gaps.length === blocks.length + 1`，`gaps[0]` 是首块之前的文本，
   * `gaps[blocks.length]` 是末块之后的文本（通常只有一个换行或空字符串）。
   */
  gaps: string[];
  /** 文档是否以 BOM 开头；保存时要原样还原。 */
  bom: boolean;
  /** 行尾风格，保存时用于新建块（未编辑块由原文切片自带）。 */
  eol: '\n' | '\r\n';
}

/** 一次保存时，被判为「已编辑」的块所对应的新内容。 */
export interface BlockEdit {
  /** 要替换的块序号，对应 `BlockRange.index`。 */
  index: number;
  /** 该块的新 Markdown 文本（会走 serializer）。 */
  markdown: string;
}

/** 序列化选项。 */
export interface SerializeOptions {
  /** 被编辑的块。没出现在这里的块一律输出原文切片。 */
  edits?: readonly BlockEdit[];
  /** 要删除的块序号。删除后连同它前面的缝隙一起省略。 */
  removed?: readonly number[];
  /** 新增到文档末尾的块（Markdown 文本），会走 serializer 之后原样追加。 */
  appended?: readonly string[];
  /**
   * 插入到指定位置的新块（ED-07）。
   *
   * 以前新增块一律走 `appended` 落到文件末尾，在文档中间插入的公式、表格、折叠块
   * 保存后全跑到最后。`after` 是它前面那个**保留下来的原文块**的序号，
   * `-1` 表示插在正文最前面（有 frontmatter 时在 frontmatter 之后）。
   * 同一个 `after` 的多项按给定顺序输出。
   */
  inserted?: readonly BlockInsert[];
}

/** 一个插入到指定位置的新块。 */
export interface BlockInsert {
  /** 前一个保留块的原文序号；`-1` 表示正文开头。 */
  after: number;
  /** 新块的 Markdown 文本。 */
  markdown: string;
}

/** 块身份追踪的判定结果。 */
export interface BlockStatus {
  index: number;
  type: string;
  edited: boolean;
  /** 该块当前的原文（未编辑）或序列化结果（已编辑）。 */
  text: string;
}

/** mdast 顶层节点类型别名，供映射层使用。 */
export type TopLevelNode = RootContent;
