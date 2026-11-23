/**
 * 相关笔记的候选集查询（AI-07）。
 *
 * ## 为什么需要「候选集」
 *
 * `findRelated()` 是纯函数，对候选集逐条打分。但**不能把全库都丢进去**：
 * 1 万篇笔记时，每篇都要算标题二元组、正文词交集、标签交集，单次是毫秒级，
 * 乘 1 万就是几十秒。而侧栏「相关」是打开笔记就要显示的常驻区域。
 *
 * 所以先用 SQL 把候选缩到几十条，再交给纯函数打分：
 *
 * - **共同标签**（最强且最便宜）：`tags` 表按 tag 反查，一次 join 拿到所有
 *   共享标签的笔记；
 * - **正文词命中**：拿目标笔记的高频词去 `chunks_fts` 查，按命中块数排序；
 * - 两路合并去重，上限由调用方给。
 *
 * 反链与出链不在这里查——`IndexStore.backlinks()` 已经能拿反链，
 * 出链读 `links` 表。它们作为「必然相关」单独补进结果，不参与候选排序。
 */

import type { DatabaseSync } from 'node:sqlite';

/** 一条候选的索引侧数据（不含打分，打分在 `@zznote/ai`）。 */
export interface RelatedCandidateRow {
  path: string;
  title: string;
  /** 该笔记的标签。 */
  tags: string[];
  /** 命中目标笔记关键词的块数（用于排序，也是「有多相关」的粗信号）。 */
  hitChunks: number;
}

/** 从 row 里安全取值。 */
function text(row: unknown, key: string): string {
  if (typeof row !== 'object' || row === null) return '';
  const value = (row as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

function number(row: unknown, key: string): number {
  if (typeof row !== 'object' || row === null) return 0;
  const value = (row as Record<string, unknown>)[key];
  if (typeof value === 'number') return value;
  return typeof value === 'bigint' ? Number(value) : 0;
}

/**
 * 按共同标签找候选。
 *
 * `tags` 表没有 path 列，要 join `files`。用 `file_id` 反查比按路径 join 快，
 * 因为 `tags_tag` 索引直接命中。
 */
export function candidatesByTag(
  db: DatabaseSync,
  tags: readonly string[],
  exclude: string,
  limit: number,
): RelatedCandidateRow[] {
  if (tags.length === 0) return [];

  const placeholders = tags.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT f.path AS path, f.title AS title, count(t.tag) AS shared
         FROM tags t JOIN files f ON f.id = t.file_id
        WHERE t.tag IN (${placeholders}) AND f.path <> ? AND f.kind <> 'html'
        GROUP BY f.id
        ORDER BY shared DESC, f.path
        LIMIT ?`,
    )
    .all(...tags, exclude, limit);

  return rows.map((row) => ({
    path: text(row, 'path'),
    title: text(row, 'title'),
    tags: [],
    hitChunks: 0,
  }));
}

/**
 * 按正文词找候选。
 *
 * 用 FTS 的 OR 查询（与 RET-01 同一个教训：中文长查询用 AND 几乎查不到东西）。
 * 返回的是**命中块数**，按块数降序——命中 5 个块的笔记显然比命中 1 个的相关。
 */
export function candidatesByTerms(
  db: DatabaseSync,
  terms: readonly string[],
  exclude: string,
  limit: number,
): { path: string; hitChunks: number }[] {
  if (terms.length === 0) return [];

  // FTS5 的列过滤语法：匹配 seg 列（正文），不带 title_seg/heading_seg，
  // 避免「标题相同但内容无关」的笔记挤进来。
  const query = terms.map((term) => `seg:"${term.replace(/"/g, '""')}"`).join(' OR ');
  try {
    const rows = db
      .prepare(
        `SELECT f.path AS path, count(*) AS hits
           FROM chunks_fts
           JOIN chunks c ON c.rowid = chunks_fts.rowid
           JOIN files f ON f.id = c.file_id
          WHERE chunks_fts MATCH ? AND f.path <> ? AND f.kind <> 'html'
          GROUP BY f.id
          ORDER BY hits DESC, f.path
          LIMIT ?`,
      )
      .all(query, exclude, limit);
    return rows.map((row) => ({ path: text(row, 'path'), hitChunks: number(row, 'hits') }));
  } catch {
    // FTS 语法错误（词里有特殊字符）不该让整个面板挂掉——退化为「没有正文候选」，
    // 标签与链接信号仍然有效。
    return [];
  }
}

/**
 * 一篇笔记所有块的 `seg`（分好的词串）。
 *
 * 用于算「本文件的高频词」——不能用 `term_df`（那是全库文档频率）。
 * 上限 200 块：一篇再长的笔记也不该因为取词把内存打爆，
 * 前 200 块已经足够代表主题（块按 `ord` 顺序，就是阅读顺序）。
 */
export function chunkSegmentsOf(db: DatabaseSync, path: string, limit = 200): string[] {
  const rows = db
    .prepare(
      `SELECT c.seg AS seg
         FROM chunks c JOIN files f ON f.id = c.file_id
        WHERE f.path = ?
        ORDER BY c.ord
        LIMIT ?`,
    )
    .all(path, limit);
  return rows.map((row) => text(row, 'seg')).filter((seg) => seg !== '');
}

/** 批量取若干笔记的标签（一次查询，避免 N 次往返）。 */
export function tagsOfMany(db: DatabaseSync, paths: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (paths.length === 0) return out;

  const placeholders = paths.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT f.path AS path, t.tag AS tag
         FROM tags t JOIN files f ON f.id = t.file_id
        WHERE f.path IN (${placeholders})`,
    )
    .all(...paths);

  for (const row of rows) {
    const path = text(row, 'path');
    const tag = text(row, 'tag');
    if (!path || !tag) continue;
    const list = out.get(path);
    if (list) list.push(tag);
    else out.set(path, [tag]);
  }
  return out;
}

/**
 * 出链目标（`[[X]]`）。
 *
 * `links.target` 存的是原文（可能是 `笔记` 或 `目录/笔记`），不是解析后的路径。
 * 这里返回原文，由调用方的 `normalize` 去匹配路径——与 `findRelated`
 * 的归一化规则保持一致（它会对两边都做 `normalize`）。
 */
export function outLinksOf(db: DatabaseSync, path: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT l.target AS target
         FROM links l JOIN files f ON f.id = l.src_file
        WHERE f.path = ?`,
    )
    .all(path);
  return rows.map((row) => text(row, 'target')).filter((target) => target !== '');
}
