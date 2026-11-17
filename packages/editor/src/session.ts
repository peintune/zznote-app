/**
 * 编辑会话（ED-01）。
 *
 * 职责：把「Markdown 解析 → Tiptap 文档 → 用户编辑 → 保存」串成一个对象，
 * 并保证块身份追踪正确：**只有被编辑过的块才走 serializer，其余块原样输出**。
 *
 * ## 块身份为什么用「序列对齐」而不是「数组下标」
 *
 * ADR 0006 把「编辑状态与 sourceRange 的对应」列为最大风险。踩过的两个坑：
 *
 * 1. **按下标比较会因删除而整体错位**：删掉中间的段落，后面每个节点的下标都减一，
 *    逐下标比较会把后续所有块都标脏，保存时它们就都被重新序列化了——列表会被重排、
 *    表格对齐会被改写，违背「只重新序列化编辑过的块」。
 * 2. **基线不能用原文切片**：原文 `- 甲\n- 乙` 与它的序列化结果可能不同，
 *    拿原文当基线会让「撤销回原样」被判成仍然脏。
 *
 * 因此这里做两件事：
 * - 每个块同时保存 `sourceRaw`（原文切片，保真输出用）与 `baseline`（初始序列化文本，比较用）；
 * - `replaceDoc` 用 LCS 对齐新旧节点序列，按「内容是否相同」判断保留/删除/新增，
 *   下标位移不再影响判定。
 */

import { mdastToDoc } from './mapping';
import { tiptapDocToMdast } from './mapping-reverse';
import type { MappedDoc, TiptapDoc, TiptapNode } from './mapping-types';
import { parseMarkdown, serializeDocument, stringifyNode } from './markdown';
import { nodeFromTiptap } from './mapping-node';
import type { BlockEdit, BlockInsert, ParsedDocument } from './types';

/** 一个块当前的编辑状态。 */
interface TrackedBlock {
  /** 原文块序号。新增块为 `null`。 */
  sourceIndex: number | null;
  /** 原文切片；未编辑时保存直接输出它。新增块为空串。 */
  sourceRaw: string;
  /** 初始序列化文本，只用于判断「有没有变」。 */
  baseline: string;
  /** 当前序列化文本。 */
  current: string;
  /** 是否被编辑过。 */
  dirty: boolean;
  /** 是否已被删除（保存时不再输出）。 */
  deleted: boolean;
}

export interface EditorSessionOptions {
  /** 变更通知；UI 用它刷新「已保存/未保存」与变更清单。 */
  onChange?: (state: EditorSessionState) => void;
}

export interface EditorSessionState {
  /** 是否有未保存的改动。 */
  dirty: boolean;
  /** 被改动的块序号（原文块序号；新增块为 -1）。 */
  changedIndices: number[];
  /** 块总数。 */
  blockCount: number;
}

/**
 * 编辑会话。
 *
 * ```ts
 * const session = new EditorSession(markdown);
 * session.getDoc();                 // 交给 Tiptap 的初始文档
 * session.replaceNode(1, node);     // 用户编辑了第 1 个节点
 * session.save();                   // 保真输出
 * ```
 */
export class EditorSession {
  private parsed: ParsedDocument;
  private mapped: MappedDoc;
  private blocks: TrackedBlock[];
  private readonly onChange?: (state: EditorSessionState) => void;

  constructor(markdown: string, options: EditorSessionOptions = {}) {
    this.onChange = options.onChange;
    this.parsed = parseMarkdown(markdown);
    this.mapped = mdastToDoc(this.parsed.tree.children, { blocks: this.parsed.blocks });
    this.blocks = this.createTracked(this.mapped, this.parsed);
  }

  /** 由映射结果建立追踪表。 */
  private createTracked(mapped: MappedDoc, parsed: ParsedDocument): TrackedBlock[] {
    return mapped.doc.content.map((node, position) => {
      const sourceIndex = mapped.sourceBlocks[position] ?? null;
      const serialized = serializeTiptap(node);
      return {
        sourceIndex,
        sourceRaw: sourceIndex === null ? '' : (parsed.blocks[sourceIndex]?.raw ?? ''),
        baseline: serialized,
        current: serialized,
        dirty: false,
        deleted: false,
      };
    });
  }

  /** 初始 Tiptap 文档。 */
  getDoc(): TiptapDoc {
    return this.mapped.doc;
  }

  /** 原文块表，UI 的变更清单用。 */
  getSourceBlocks(): ParsedDocument['blocks'] {
    return this.parsed.blocks;
  }

  /**
   * 用编辑后的节点替换第 `position` 个正文节点。
   * 返回本次是否真的产生了改动。
   */
  replaceNode(position: number, node: TiptapNode): boolean {
    const tracked = this.blocks[position];
    if (!tracked) throw new Error(`节点序号越界：${position}（共 ${this.blocks.length} 个）`);

    const next = serializeTiptap(node);
    const dirty = next !== tracked.baseline;
    const changed = next !== tracked.current || dirty !== tracked.dirty;
    tracked.current = next;
    tracked.dirty = dirty;
    if (changed) this.emit();
    return changed;
  }

  /**
   * 整篇替换：用新的 Tiptap 文档覆盖。用于撤销/重做后重新对齐。
   *
   * 对齐策略见 `alignBlocks`：先用 LCS 找出「内容完全相同」的锚点，
   * 再在锚点之间的区间里按位置配对——这样「某块被改写」不会被误判成
   * 「删掉一块 + 新增一块」，块身份得以保留。
   */
  replaceDoc(doc: TiptapDoc): void {
    const newKeys = doc.content.map((node) => serializeTiptap(node));
    const alignment = alignBlocks(
      this.blocks.map((block) => block.current),
      newKeys,
    );

    // 按新文档里的顺序排好：保留块与新增块交错，被删除的块放在最后（它们不占位置）。
    // 以前新增块一律排到末尾，保存时就会落到文件末尾——在文档中间插入的公式、表格、
    // 折叠块全跑到最后一行去了（ED-07 修）。
    const byNewIndex = new Map<number, TrackedBlock>();
    for (const { oldIndex, newIndex } of alignment.kept) {
      const old = this.blocks[oldIndex]!;
      const current = newKeys[newIndex]!;
      byNewIndex.set(newIndex, {
        ...old,
        current,
        // 内容回到基线就视为干净（撤销场景）。
        dirty: current !== old.baseline,
        deleted: false,
      });
    }
    for (const newIndex of alignment.added) {
      byNewIndex.set(newIndex, {
        sourceIndex: null,
        sourceRaw: '',
        baseline: '',
        current: newKeys[newIndex]!,
        dirty: true,
        deleted: false,
      });
    }

    const nextBlocks: TrackedBlock[] = [];
    for (let newIndex = 0; newIndex < newKeys.length; newIndex += 1) {
      const block = byNewIndex.get(newIndex);
      if (block) nextBlocks.push(block);
    }

    // 被删除的块保留记录并标脏，save 时按 `removed` 处理。
    for (const oldIndex of alignment.removed) {
      nextBlocks.push({ ...this.blocks[oldIndex]!, current: '', dirty: true, deleted: true });
    }

    this.blocks = nextBlocks;
    this.emit();
  }

  /** 是否有未保存改动。 */
  isDirty(): boolean {
    return this.blocks.some((block) => block.dirty);
  }

  /** 当前状态快照。 */
  getState(): EditorSessionState {
    const changedIndices: number[] = [];
    for (const block of this.blocks) {
      if (!block.dirty) continue;
      changedIndices.push(block.sourceIndex ?? -1);
    }
    return { dirty: changedIndices.length > 0, changedIndices, blockCount: this.blocks.length };
  }

  /**
   * 生成保存用的 Markdown。
   *
   * 干净的块由 `serializeDocument` 直接输出原文切片；脏块输出当前序列化文本；
   * 新增块按新下标顺序插入到 `appended`（由 `serializeDocument` 追加到末尾）；
   * 被删除的块走 `removed`。
   */
  save(): string {
    const edits: BlockEdit[] = [];
    const inserted: BlockInsert[] = [];
    const removed: number[] = [];

    // 追踪表已按编辑器里的顺序排好（见 `replaceDoc`）。新增块记下「它前面最近的一个
    // 保留原文块」，保存时就插在那个块后面，而不是一律追加到文件末尾。
    let lastKept = -1;
    for (const block of this.blocks) {
      if (block.deleted) {
        if (block.sourceIndex !== null) removed.push(block.sourceIndex);
        continue;
      }
      if (block.sourceIndex !== null) {
        lastKept = block.sourceIndex;
        if (block.dirty) edits.push({ index: block.sourceIndex, markdown: block.current });
      } else if (block.current) {
        inserted.push({ after: lastKept, markdown: block.current });
      }
    }

    return serializeDocument(this.parsed, { edits, removed, inserted });
  }

  /**
   * 保存后重建基线。
   *
   * 不传参时用当前编辑结果的 `save()` 输出当新基线——不能只改 `baseline` 字段，
   * 因为 `parsed` 里存的仍是旧原文切片，下次 save 会把旧内容又吐出来。
   */
  markSaved(markdown?: string): ParsedDocument {
    const nextMarkdown = markdown ?? this.save();
    this.parsed = parseMarkdown(nextMarkdown);
    this.mapped = mdastToDoc(this.parsed.tree.children, { blocks: this.parsed.blocks });
    this.blocks = this.createTracked(this.mapped, this.parsed);
    this.emit();
    return this.parsed;
  }

  private emit(): void {
    this.onChange?.(this.getState());
  }
}

/** Tiptap 节点 → Markdown 文本。 */
function serializeTiptap(node: TiptapNode): string {
  const mdast = nodeFromTiptap(node);
  if (mdast.length === 0) return '';
  return mdast.map((child) => stringifyNode(child)).join('\n\n');
}

/** 块对齐结果。 */
export interface BlockAlignment {
  /** 保留（可能是内容被改写）的块，旧下标与新下标的配对。 */
  kept: { oldIndex: number; newIndex: number }[];
  /** 新增的块（新下标）。 */
  added: number[];
  /** 被删除的块（旧下标）。 */
  removed: number[];
}

/**
 * 对齐新旧节点序列。
 *
 * 不能直接用 LCS 的结果当对齐结果：LCS 把「A 被改成 B」拆成「删 A + 增 B」，
 * 于是块身份丢失，撤销回 A 时也无法恢复成干净状态。
 *
 * 做法分两层：
 * 1. 用 LCS 找出「内容完全相同」的锚点（这些块一定没变）；
 * 2. 锚点把序列切成若干段，同段内的「旧块」与「新块」按位置一一配对（视为改写）；
 *    多出来的旧块算删除，多出来的新块算新增。
 *
 * 这正是 ProseMirror 自己的 mapping 思路：位置偏移无关紧要，锚点才可靠。
 */
export function alignBlocks(
  oldKeys: readonly string[],
  newKeys: readonly string[],
): BlockAlignment {
  const anchors = lcsMatch(oldKeys, newKeys);

  const kept: { oldIndex: number; newIndex: number }[] = [];
  const added: number[] = [];
  const removed: number[] = [];

  // 在 [oldStart, oldEnd) × [newStart, newEnd) 这一段里按位置配对。
  const pairSegment = (
    oldStart: number,
    oldEnd: number,
    newStart: number,
    newEnd: number,
  ): void => {
    const oldCount = oldEnd - oldStart;
    const newCount = newEnd - newStart;
    const paired = Math.min(oldCount, newCount);
    for (let offset = 0; offset < paired; offset += 1) {
      kept.push({ oldIndex: oldStart + offset, newIndex: newStart + offset });
    }
    for (let offset = paired; offset < oldCount; offset += 1) {
      removed.push(oldStart + offset);
    }
    for (let offset = paired; offset < newCount; offset += 1) {
      added.push(newStart + offset);
    }
  };

  let oldCursor = 0;
  let newCursor = 0;
  for (const [oldIndex, newIndex] of anchors) {
    pairSegment(oldCursor, oldIndex, newCursor, newIndex);
    kept.push({ oldIndex, newIndex });
    oldCursor = oldIndex + 1;
    newCursor = newIndex + 1;
  }
  pairSegment(oldCursor, oldKeys.length, newCursor, newKeys.length);

  // 按新下标排序，保持编辑器里的顺序；新增块位置由 newIndex 决定。
  kept.sort((a, b) => a.newIndex - b.newIndex);
  added.sort((a, b) => a - b);

  return { kept, added, removed };
}

/**
 * 最长公共子序列，返回 `[旧下标, 新下标]` 对，按新旧顺序升序。
 * 用于在「节点被增删」后仍能认出哪些块是同一条。
 */
export function lcsMatch(a: readonly string[], b: readonly string[]): [number, number][] {
  const rows = a.length;
  const cols = b.length;
  // dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度。
  const dp: number[][] = Array.from({ length: rows + 1 }, () =>
    new Array<number>(cols + 1).fill(0),
  );

  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

export { tiptapDocToMdast };
