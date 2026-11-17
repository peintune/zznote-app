/**
 * 反链与标签的 SQL 查询（ED-05）。
 *
 * 从 `store.ts` 抽出来：`IndexStore` 已经承担「文件 / 块 / FTS / term_df」四类写入，
 * 再加一组只读的知识图谱查询就超过 400 行上限。这里只依赖
 * `DatabaseSync`，所有参数都是注入的，因此可以脱离 `IndexStore` 单测。
 *
 * 保留 `store.ts` 的同名方法作为薄封装（调用方不需要知道拆分）。
 */

import type { DatabaseSync } from 'node:sqlite';

import { linkTargetsPath, noteBaseName, type ChunkCandidate } from './mentions';

/** 一条反链的来源（已链接的那一类）。 */
export interface BacklinkSource {
  path: string;
  title: string;
  /** `wiki` / `embed` / `md`。 */
  kind: string;
}

/** 从 row 里安全取值（`node:sqlite` 返回 `SQLOutputValue`，需要收窄）。 */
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
 * 反向链接：谁链接到了 `path`。
 *
 * 按主名匹配而不是整串路径：`[[笔记]]`、`[[目录/笔记]]`、`[[笔记.md]]` 都算。
 * 三段 SQL 条件覆盖这三种写法，最后再用运行时同一个 `linkTargetsPath`
 * 精确判一次——SQL 的 `LIKE '%/base'` 只做预筛（`目录/目标副本` 也会命中）。
 */
export function queryBacklinks(db: DatabaseSync, path: string): BacklinkSource[] {
  const base = noteBaseName(path);
  if (base === '') return [];

  const rows = db
    .prepare(
      `SELECT DISTINCT f.path AS path, f.title AS title, l.kind AS kind, l.target AS target
         FROM links l
         JOIN files f ON f.id = l.src_file
        WHERE l.target = ? OR l.target = ? OR l.target LIKE ?
        ORDER BY f.path`,
    )
    .all(base, `${base}.md`, `%/${base}`);

  return rows
    .filter((row) => linkTargetsPath(text(row, 'target'), path))
    .map((row) => ({
      path: text(row, 'path'),
      title: text(row, 'title'),
      kind: text(row, 'kind'),
    }));
}

/**
 * 找出正文里提到某个短语的块。
 *
 * 用 `LIKE` 而不是 FTS5：标题常是 2–3 个字的短词，FTS5 的分词召回在这种长度上
 * 很不可靠（手册 08 记过两字中文要降级为 `LIKE`）。`chunks` 表比 `files` 大，
 * 但 `LIKE '%x%'` 是全表扫——这里靠 `LIMIT` 兜底。
 */
export function queryChunksContaining(
  db: DatabaseSync,
  phrase: string,
  limit = 200,
): ChunkCandidate[] {
  const needle = phrase.trim();
  if (needle === '') return [];
  // 转义 `%_\`：标题里带这些字符虽然少见，但拼进 LIKE 会变成通配符。
  const escaped = needle.replace(/[%_\\]/g, (char) => `\\${char}`);
  const rows = db
    .prepare(
      `SELECT f.path AS path, c.text AS text, c.start_line AS start_line
         FROM chunks c
         JOIN files f ON f.id = c.file_id
        WHERE c.text LIKE ? ESCAPE '\\'
        LIMIT ?`,
    )
    .all(`%${escaped}%`, limit);

  return rows.map((row) => ({
    path: text(row, 'path'),
    text: text(row, 'text'),
    startLine: number(row, 'start_line'),
  }));
}

/** 某个文件的标签。 */
export function queryTagsOf(db: DatabaseSync, path: string): string[] {
  const rows = db
    .prepare(
      `SELECT t.tag AS tag FROM tags t JOIN files f ON f.id = t.file_id
        WHERE f.path = ? ORDER BY t.tag`,
    )
    .all(path);
  return rows.map((row) => text(row, 'tag'));
}

/** 全库标签及每个标签的笔记数，按使用次数降序。 */
export function queryAllTags(db: DatabaseSync, limit = 500): { tag: string; count: number }[] {
  const rows = db
    .prepare(`SELECT tag, count(*) AS n FROM tags GROUP BY tag ORDER BY n DESC, tag ASC LIMIT ?`)
    .all(limit);
  return rows.map((row) => ({ tag: text(row, 'tag'), count: number(row, 'n') }));
}

/** 某个标签下的笔记。 */
export function queryFilesByTag(
  db: DatabaseSync,
  tag: string,
  limit = 200,
): { path: string; title: string }[] {
  const rows = db
    .prepare(
      `SELECT f.path AS path, f.title AS title
         FROM tags t JOIN files f ON f.id = t.file_id
        WHERE t.tag = ? ORDER BY f.path LIMIT ?`,
    )
    .all(tag, limit);
  return rows.map((row) => ({ path: text(row, 'path'), title: text(row, 'title') }));
}
