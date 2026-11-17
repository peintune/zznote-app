/**
 * 映射层的公共类型。
 *
 * 正反两个方向（`mapping.ts` / `mapping-reverse.ts`）共用，避免循环依赖。
 */

/** Tiptap/ProseMirror 的 JSON 节点。 */
export interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: TiptapMark[];
  text?: string;
}

export interface TiptapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TiptapDoc {
  type: 'doc';
  content: TiptapNode[];
}

/** 映射结果：文档 + 每个顶层节点来自哪一块。 */
export interface MappedDoc {
  doc: TiptapDoc;
  /** `sourceBlocks[i]` 是 `doc.content[i]` 对应的原文块序号；`null` 表示新生成、无原文。 */
  sourceBlocks: (number | null)[];
}

/** 转换选项。 */
export interface MapOptions {
  /** 顶层块范围，来自 `ParsedDocument.blocks`。 */
  blocks: readonly { index: number; type: string }[];
}
