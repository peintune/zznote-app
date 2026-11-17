/**
 * 检索范围（AI-12）。
 *
 * 问笔记要支持「只问当前这篇」「只问某个文件夹」，并且默认**只在文档类文件里检索**——
 * 实测 `/work` 这类含代码的库里，第 0 跳 24 条候选有 6~21 条是代码片段，
 * 问「签名证书放在哪里」命中的是源码里的变量名，真正的笔记被挤出名额。
 *
 * ## 为什么不是在 SQL 的 JOIN 里加 `WHERE f.kind IN (...)`
 *
 * 直觉做法，但**在大库上慢两个数量级**。实测 24.6 万文件、482 万块的库，
 * 同一个查询：
 *
 * | 做法 | 耗时 |
 * |---|---|
 * | 无过滤，`ORDER BY bm25 LIMIT 24` | 0.1~2.5 秒 |
 * | JOIN 里 `AND f.kind IN (…)` | **11~28 秒** |
 * | `rowid IN (子查询)` 约束 FTS | **27 秒** |
 * | FTS 子查询先排序取前 N 条，再 JOIN，代码里按范围过滤（本文件） | **0.1~0.4 秒** |
 *
 * 慢的原因：过滤条件在 `files` 表上，FTS 引擎看不见它，只能先给全部命中行（这里是 26 万行）
 * 逐个算 BM25，再 join 过滤。而「先取前 N 条再过滤」让 FTS 只排序一次、只 join N 行。
 *
 * 代价是**过取后过滤可能取不满**：前 N 条里范围内的不够 `limit` 条。对策是 N 取得足够大
 * （`OVERFETCH`），并在取不满时如实返回更少的结果，而不是放宽范围——
 * 用户问「只问这篇」得到别的笔记的内容，比得到「没找到」糟糕得多。
 */

import type { DatabaseSync } from 'node:sqlite';

import { asNumber, asText } from './rows';
import { buildMatchQuery, segmentQuery } from './segment';

/** 块级命中。 */
export interface ScopedHit {
  path: string;
  title: string;
  chunkId: number;
  headingPath: string;
  text: string;
  score: number;
}

/** 文档类文件：笔记问答默认只在这些里面找。代码、网页、图片、音视频不进。 */
export const DOCUMENT_KINDS: readonly string[] = ['md', 'text', 'docx', 'pptx', 'xlsx', 'pdf'];

/** 检索范围。字段缺省 = 不限制那一维。 */
export interface SearchScope {
  /** 只取这些类型的文件。缺省不限（评测与旧调用方保持原行为）。 */
  kinds?: readonly string[];
  /** 只取这一个文件（相对路径，`/` 分隔）。「只问当前笔记」。 */
  file?: string;
  /** 只取这个文件夹下的文件（相对路径，不带结尾 `/`）。 */
  folder?: string;
}

/** 范围是否没有任何限制。 */
export function isUnscoped(scope: SearchScope | undefined): boolean {
  return (
    scope === undefined ||
    (scope.kinds === undefined && scope.file === undefined && scope.folder === undefined)
  );
}

/**
 * 一个文件是否在范围内。
 *
 * 路径比较**按目录边界**：`folder: '笔记'` 不能命中 `笔记本/a.md`。
 * 用 `startsWith(folder + '/')` 而不是 `startsWith(folder)`，后者是文件夹范围最常见的错。
 */
export function inScope(path: string, kind: string, scope: SearchScope | undefined): boolean {
  if (isUnscoped(scope)) return true;
  const { kinds, file, folder } = scope as SearchScope;
  if (kinds !== undefined && !kinds.includes(kind)) return false;
  if (file !== undefined && path !== file) return false;
  if (folder !== undefined && folder !== '' && !path.startsWith(`${folder}/`)) return false;
  return true;
}

/**
 * 过取倍数。有范围时，先取 `limit × OVERFETCH` 条再过滤。
 *
 * 取多大：实测前 1000 条里文档类有 31~103 条，足够填满 24 个名额；
 * 3000 条再多拿到一些但耗时涨 2 倍。1000 是「够用且快」的拐点。
 * 单文件范围命中的块很少，过取的意义在于从全库排名里把这一篇的块捞出来，
 * 所以单文件用更大的窗口（`FILE_OVERFETCH_ROWS`）。
 */
export const OVERFETCH_ROWS = 1000;
export const FILE_OVERFETCH_ROWS = 5000;

/** 给定范围与 `limit`，该向 FTS 要多少行。 */
export function fetchWindow(limit: number, scope: SearchScope | undefined): number {
  if (isUnscoped(scope)) return limit;
  const base = scope?.file !== undefined ? FILE_OVERFETCH_ROWS : OVERFETCH_ROWS;
  return Math.max(base, limit);
}

/**
 * 块级 BM25 检索，可带范围。
 *
 * 无范围时就是一条普通的 `ORDER BY bm25 LIMIT n`（与改动前完全一致）。
 * 有范围时走「FTS 子查询先排序取前 N 条，再 JOIN，代码里过滤」——原因见文件头的实测表。
 *
 * **内层 `ORDER BY score LIMIT ?` 是性能的关键**：它让 FTS 只排序一次，
 * JOIN 只发生在 N 行上。把它改成 JOIN 里过滤会慢两个数量级。
 */
export function searchChunks(
  db: DatabaseSync,
  query: string,
  limit: number,
  scope?: SearchScope,
): ScopedHit[] {
  const match = buildMatchQuery(segmentQuery(query));
  if (!match) return [];

  const window = fetchWindow(limit, scope);
  const rows = db
    .prepare(
      `SELECT f.path AS path, f.title AS title, f.kind AS kind, c.id AS chunk_id,
              c.heading_path AS heading_path, c.text AS text, s.score AS score
         FROM (SELECT rowid AS id, bm25(chunks_fts, 4.0, 2.0, 1.0) AS score
                 FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY score LIMIT ?) s
         JOIN chunks c ON c.id = s.id
         JOIN files f ON f.id = c.file_id
        ORDER BY s.score`,
    )
    .all(match, window);

  const hits: ScopedHit[] = [];
  for (const row of rows) {
    if (!inScope(asText(row, 'path'), asText(row, 'kind'), scope)) continue;
    hits.push({
      path: asText(row, 'path'),
      title: asText(row, 'title'),
      chunkId: asNumber(row, 'chunk_id'),
      headingPath: asText(row, 'heading_path'),
      text: asText(row, 'text'),
      score: asNumber(row, 'score'),
    });
    if (hits.length >= limit) break;
  }
  return hits;
}
