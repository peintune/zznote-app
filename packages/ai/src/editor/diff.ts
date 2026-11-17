/**
 * 行内差异预览（AI-04）。
 *
 * 手册要求「结果以**行内差异预览**显示（删除的标红，新增的标绿），可以接受、
 * 拒绝、重新生成。**不要**直接覆盖原文」。
 *
 * ## 为什么用词级 diff 而不是行级
 *
 * 润色/精简这类操作的改动往往是「换一个词」「调一下语序」，
 * 行级 diff 会把整行标成「全删全增」，用户根本看不出模型改了什么，
 * 也就没法判断该不该接受。
 *
 * ## 为什么不用 LCS 动态规划
 *
 * 标准 LCS 是 O(n·m)，2000 字的段落就是 400 万次比较——在编辑器里同步算
 * 会明显卡顿。这里用「共同前缀/后缀裁剪 + 长度兜底」：
 * 文本改动通常集中在局部，裁掉共同前后缀后剩余部分很短，
 * 直接标成「删除 + 新增」反而比逐词对齐更易读（也更快）。
 */

/** 一个差异片段。 */
export interface DiffSegment {
  type: 'equal' | 'delete' | 'insert';
  text: string;
}

/** 差异结果。 */
export interface DiffResult {
  segments: DiffSegment[];
  /** 是否有改动（无改动时界面不该弹预览）。 */
  changed: boolean;
  /** 删除的字数 / 新增的字数（界面展示「-12 +18」）。 */
  removed: number;
  added: number;
}

/** 超过这个长度就不再逐词对齐（保底：直接整段替换）。 */
const MAX_ALIGN_LENGTH = 2000;

/**
 * 计算两段文本的差异。
 *
 * `before` 是原文，`after` 是模型输出。
 */
export function diffText(before: string, after: string): DiffResult {
  if (before === after) {
    return { segments: [{ type: 'equal', text: before }], changed: false, removed: 0, added: 0 };
  }

  // ① 裁掉共同前缀与后缀：绝大多数改动都是局部的。
  const prefix = commonPrefix(before, after);
  const suffix = commonSuffix(before.slice(prefix), after.slice(prefix));

  const beforeMiddle = before.slice(prefix, before.length - suffix);
  const afterMiddle = after.slice(prefix, after.length - suffix);

  const segments: DiffSegment[] = [];
  if (prefix > 0) segments.push({ type: 'equal', text: before.slice(0, prefix) });

  // ② 中间部分：短则逐词对齐，长则整段替换。
  if (beforeMiddle.length > 0 || afterMiddle.length > 0) {
    if (beforeMiddle.length + afterMiddle.length <= MAX_ALIGN_LENGTH) {
      segments.push(...alignWords(beforeMiddle, afterMiddle));
    } else {
      if (beforeMiddle !== '') segments.push({ type: 'delete', text: beforeMiddle });
      if (afterMiddle !== '') segments.push({ type: 'insert', text: afterMiddle });
    }
  }

  if (suffix > 0) segments.push({ type: 'equal', text: before.slice(before.length - suffix) });

  return {
    segments: mergeAdjacent(segments),
    changed: true,
    removed: countChars(beforeMiddle),
    added: countChars(afterMiddle),
  };
}

/**
 * 词级对齐（简化版 LCS）。
 *
 * 只在一个「窗口」内做 LCS：先把两段切成词，取较短序列的长度作为上限，
 * 超过 200 个词就放弃对齐（整段替换更易读）。
 */
function alignWords(before: string, after: string): DiffSegment[] {
  const left = tokenize(before);
  const right = tokenize(after);
  if (left.length * right.length > 40_000) {
    return [
      ...(before === '' ? [] : [{ type: 'delete' as const, text: before }]),
      ...(after === '' ? [] : [{ type: 'insert' as const, text: after }]),
    ];
  }

  // 标准 LCS 表（规模已被上面的上限约束）。
  const table: number[][] = Array.from({ length: left.length + 1 }, () =>
    new Array<number>(right.length + 1).fill(0),
  );
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i]![j] =
        left[i] === right[j]
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }

  const segments: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      pushSegment(segments, 'equal', left[i]!);
      i += 1;
      j += 1;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      pushSegment(segments, 'delete', left[i]!);
      i += 1;
    } else {
      pushSegment(segments, 'insert', right[j]!);
      j += 1;
    }
  }
  while (i < left.length) {
    pushSegment(segments, 'delete', left[i]!);
    i += 1;
  }
  while (j < right.length) {
    pushSegment(segments, 'insert', right[j]!);
    j += 1;
  }

  return segments;
}

/**
 * 切词。
 *
 * 中文按**单字**切而不是词：单字粒度能让「把『很好』改成『不错』」
 * 只标红两个字而不是整句，预览更精确。英文按空格与标点切。
 */
function tokenize(text: string): string[] {
  return text.match(/[\u4e00-\u9fff]|[a-zA-Z0-9]+|[^\s]/g) ?? [];
}

/** 相邻同类片段合并（否则会出现一堆单字的 delete）。 */
function mergeAdjacent(segments: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const segment of segments) {
    if (segment.text === '') continue;
    const last = out.at(-1);
    if (last && last.type === segment.type) last.text += segment.text;
    else out.push({ ...segment });
  }
  return out;
}

function pushSegment(target: DiffSegment[], type: DiffSegment['type'], text: string): void {
  const last = target.at(-1);
  if (last && last.type === type) last.text += text;
  else target.push({ type, text });
}

/** 共同前缀长度（按码点，避免切坏 emoji）。 */
function commonPrefix(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

/** 共同后缀长度。 */
function commonSuffix(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  let count = 0;
  while (
    count < a.length &&
    count < b.length &&
    a[a.length - 1 - count] === b[b.length - 1 - count]
  ) {
    count += 1;
  }
  return count;
}

/** 按码点计长度。 */
function countChars(text: string): number {
  return Array.from(text).length;
}
