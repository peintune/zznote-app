/**
 * 回答里的引用解析（AI-05）。
 *
 * 手册要求「回答里**每句话都带引用**，格式 `[1]`，点击跳到对应笔记的具体行」。
 *
 * ## 为什么引用映射必须严格校验
 *
 * 模型会编引用编号：`[7]` 但只给了 5 条证据、`[0]`、`[1,2]`、`[1-3]` 各种写法都有。
 * 如果把不存在的编号渲染成可点击的链接，用户点过去会跳到错误的笔记——
 * 这比「没有链接」糟糕得多，因为他会以为那段话有出处。
 *
 * 所以：**编号必须在证据范围内才渲染成引用**，否则原样保留为文本（用户能看到
 * 模型给了个坏编号，也能看出这是模型的问题而不是笔记里真有这句）。
 */

/** 一条证据（回答里引用它时用它的编号）。 */
export interface CitationSource {
  /** 编号，从 1 开始（与 Prompt 里的 `[1]` 对应）。 */
  index: number;
  /** 笔记相对路径。 */
  path: string;
  /** 笔记标题。 */
  title: string;
  /** 命中位置的行号（用于跳转）。 */
  line: number;
  /** 命中片段（供 hover 预览）。 */
  snippet: string;
}

/** 解析出的一个引用。 */
export interface Citation {
  /** 原样文本（`[1]`）。 */
  raw: string;
  /** 位置（在回答文本里的起止）。 */
  start: number;
  end: number;
  /** 引用的编号。 */
  index: number;
  /** 对应的证据；编号越界时为 `null`。 */
  source: CitationSource | null;
}

/**
 * 引用标记的匹配。
 *
 * 支持模型常见的几种写法：
 * - `[1]`（手册规定的格式）
 * - `[1,2]` / `[1、2]`（一条陈述有多个出处）
 * - `[1-3]`（区间）
 *
 * **不匹配** `[文字]`（Markdown 链接文本）与 `[^1]`（脚注语法）——
 * 前者会把正常文字误判成引用，后者是另一种语义。
 */
export const CITATION_PATTERN = /\[(\d+(?:\s*[,、–-]\s*\d+)*)\]/g;

/** 解析一小段编号列表（`1,2` / `1-3`）成编号数组。 */
export function parseIndexList(text: string): number[] {
  const out: number[] = [];
  for (const piece of text.split(/\s*[,、]\s*/)) {
    const range = /^(\d+)\s*[–-]\s*(\d+)$/.exec(piece.trim());
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      // 区间过大时不展开：模型偶尔会写 `[1-999]`，展开会占满内存。
      if (to >= from && to - from <= 50) {
        for (let index = from; index <= to; index += 1) out.push(index);
      }
      continue;
    }
    const single = Number(piece.trim());
    if (Number.isInteger(single) && single > 0) out.push(single);
  }
  return out;
}

/**
 * 从回答文本里找出全部引用。
 *
 * `sources` 用于把编号映射到证据。编号越界的引用仍会被返回（`source: null`），
 * 因为界面需要知道「这里模型给了个坏引用」而不是静默丢掉。
 */
export function parseCitations(text: string, sources: readonly CitationSource[]): Citation[] {
  const byIndex = new Map(sources.map((source) => [source.index, source]));
  const citations: Citation[] = [];

  for (const match of text.matchAll(CITATION_PATTERN)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const indexes = parseIndexList(match[1] ?? '');

    // 一个 `[1,2]` 展开成两条引用（共享同一段区间），
    // 这样点击任一编号都能跳到对应笔记。
    for (const index of indexes) {
      citations.push({
        raw,
        start,
        end: start + raw.length,
        index,
        source: byIndex.get(index) ?? null,
      });
    }
  }

  return citations;
}

/** 渲染用的片段：文字或引用。 */
export type AnswerSegment =
  | { type: 'text'; text: string }
  | { type: 'citation'; raw: string; index: number; source: CitationSource };

/**
 * 把回答切成「文字 + 有效引用」的片段序列。
 *
 * 只保留**能映射到证据**的引用；越界的引用会退化成文字（保留 `[7]` 原样）。
 * 界面按这个序列渲染，保证「能点的都有出处」。
 */
export function segmentAnswer(text: string, sources: readonly CitationSource[]): AnswerSegment[] {
  const citations = parseCitations(text, sources).filter(
    (citation): citation is Citation & { source: CitationSource } => citation.source !== null,
  );

  const segments: AnswerSegment[] = [];
  let cursor = 0;
  // 同一段区间可能有多条引用（`[1,2]`），只渲染一次。
  const seenRanges = new Set<string>();

  for (const citation of citations) {
    const key = `${citation.start}:${citation.end}`;
    if (seenRanges.has(key)) continue;
    seenRanges.add(key);

    if (citation.start > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, citation.start) });
    }
    segments.push({
      type: 'citation',
      raw: citation.raw,
      index: citation.index,
      source: citation.source,
    });
    cursor = citation.end;
  }

  if (cursor < text.length) segments.push({ type: 'text', text: text.slice(cursor) });
  return segments;
}

/**
 * 引用覆盖率：多少「句」带了引用。
 *
 * 手册要求「每句话都带引用」。这个数字用于**开发期自检**与界面提示
 * （「有 3 句没有出处」），不做硬性拦截——强行要求每句都带引用会让模型
 * 给过渡句硬凑一个引用，反而更糟。
 */
export function citationCoverage(
  text: string,
  sources: readonly CitationSource[],
): {
  total: number;
  cited: number;
  ratio: number;
} {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return { total: 0, cited: 0, ratio: 0 };

  const citations = parseCitations(text, sources).filter((citation) => citation.source !== null);
  let cited = 0;
  let offset = 0;

  for (const sentence of sentences) {
    const end = offset + sentence.length;
    if (citations.some((citation) => citation.start >= offset && citation.start < end)) cited += 1;
    offset = end;
  }

  return { total: sentences.length, cited, ratio: cited / sentences.length };
}

/**
 * 切句。
 *
 * 中文按 `。！？` + 换行，英文按 `.!?`。
 * **不切列表项的换行**——列表项通常是一个完整陈述，切成两半会让覆盖率失真。
 */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？!?])\s*|\n{2,}/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
}
