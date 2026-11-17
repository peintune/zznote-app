/**
 * 检索结果的后处理（RET-01）：高亮区间、文件聚合。
 *
 * 从 `store.ts` 拆出来：这些是纯函数，与 SQL 无关，
 * 单独放能让 `store.ts` 保持在上限内，也便于单独测。
 */

/** 块级命中（与 store.SearchHit 同形；命名区分以避免 re-export 冲突）。 */
export interface ChunkHit {
  path: string;
  title: string;
  chunkId: number;
  headingPath: string;
  text: string;
  score: number;
}

/** 高亮片段：`ranges` 是相对 `text` 的需高亮区间。 */
export interface SearchSnippet {
  text: string;
  ranges: { start: number; end: number }[];
  headingPath: string;
}

/** 按文件聚合后的检索结果。 */
export interface FileSearchHit {
  path: string;
  title: string;
  /** 该文件命中的块数。 */
  hits: number;
  /** 最高分的块。 */
  best: ChunkHit;
  /** 最多 3 条片段。 */
  snippets: SearchSnippet[];
  /** 加分：标题完全命中 / 文件名命中。 */
  boost: number;
  /** 排序分（-BM25 + 加分，越大越相关）。 */
  score: number;
}

/**
 * 在文本里找出所有关键词出现的位置，返回高亮区间。
 *
 * 英文按小写做不区分大小写匹配；中文没有大小写，行为一致。
 * 区间会合并重叠部分，避免同一段文字被画两次高亮。
 */
export function highlightRanges(
  text: string,
  terms: readonly string[],
): { start: number; end: number }[] {
  const needles = terms.filter((term) => term.length > 0);
  if (needles.length === 0) return [];

  const lowered = text.toLowerCase();
  const raw: { start: number; end: number }[] = [];

  for (const term of needles) {
    const needle = term.toLowerCase();
    let index = lowered.indexOf(needle);
    while (index >= 0) {
      raw.push({ start: index, end: index + needle.length });
      index = lowered.indexOf(needle, index + needle.length);
      // 单词条最多标 50 处，避免超长文档里满屏高亮。
      if (raw.length > 500) break;
    }
  }

  if (raw.length === 0) return [];

  raw.sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [raw[0]!];
  for (const range of raw.slice(1)) {
    const last = merged[merged.length - 1]!;
    if (range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** 一行 SQL 结果（已收窄类型）。 */
export interface RawHitRow {
  path: string;
  title: string;
  chunkId: number;
  headingPath: string;
  text: string;
  score: number;
}

/** 聚合选项。 */
export interface AggregateOptions {
  /** 原始查询串（用于「标题完全命中 / 文件名命中」加分）。 */
  query: string;
  /** 分词后的词，用于高亮。 */
  terms: readonly string[];
  /** 每个文件最多保留几条片段。 */
  snippetsPerFile?: number;
}

/**
 * 把「块级命中」聚合成「文件级命中」。
 *
 * 排序分 = -BM25 + 加分：
 * - BM25 在 SQLite 里是负数且越小越相关，取反后越大越好；
 * - 标题**完全等于**查询词 +3，文件名**包含**查询词 +2（手册 08 的加分项）。
 */
export function aggregateByFile(
  rows: readonly RawHitRow[],
  options: AggregateOptions,
): FileSearchHit[] {
  const { query, terms, snippetsPerFile = 3 } = options;
  const lowered = query.trim().toLowerCase();
  const byFile = new Map<string, FileSearchHit>();

  for (const row of rows) {
    const snippet: SearchSnippet = {
      text: row.text,
      ranges: highlightRanges(row.text, terms),
      headingPath: row.headingPath,
    };

    const existing = byFile.get(row.path);
    if (!existing) {
      const baseName = row.path.split('/').pop() ?? row.path;
      let boost = 0;
      if (row.title && row.title.toLowerCase() === lowered) boost += 3;
      if (baseName.toLowerCase().includes(lowered)) boost += 2;

      const best: ChunkHit = {
        path: row.path,
        title: row.title,
        chunkId: row.chunkId,
        headingPath: row.headingPath,
        text: row.text,
        score: row.score,
      };

      byFile.set(row.path, {
        path: row.path,
        title: row.title,
        hits: 1,
        best,
        snippets: [snippet],
        boost,
        score: -row.score + boost,
      });
      continue;
    }

    existing.hits += 1;
    if (existing.snippets.length < snippetsPerFile && row.text !== existing.best.text) {
      existing.snippets.push(snippet);
    }
    if (row.score < existing.best.score) {
      existing.best = {
        path: row.path,
        title: row.title,
        chunkId: row.chunkId,
        headingPath: row.headingPath,
        text: row.text,
        score: row.score,
      };
      // 加分要重算：换了好块之后分更高。
      existing.score = -row.score + existing.boost;
    }
  }

  return [...byFile.values()].sort((a, b) => b.score - a.score);
}
