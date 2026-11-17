import type { DatabaseSync, StatementSync } from 'node:sqlite';

import { runtimeFingerprint } from './schema';
import { aggregateByFile, type FileSearchHit } from './result';
import type { ChunkCandidate } from './mentions';
import {
  queryAllTags,
  queryBacklinks,
  queryChunksContaining,
  queryFilesByTag,
  queryTagsOf,
  type BacklinkSource,
} from './graph';
import { asNumber, asText } from './rows';
import { searchChunks, type SearchScope } from './scope';
import { segmentQuery } from './segment';

export type { FileSearchHit, SearchSnippet } from './result';
export type { BacklinkSource } from './graph';
export type { SearchScope } from './scope';

export interface FileRecord {
  path: string;
  noteId: string | null;
  kind: string;
  title: string;
  mtime: number;
  size: number;
  hash: string;
  frontmatter: string | null;
  summary: string | null;
}

export interface ChunkInput {
  ord: number;
  headingPath: string;
  text: string;
  seg: string;
  titleSeg: string;
  headingSeg: string;
  startLine: number;
  endLine: number;
  hasCode: boolean;
}

export interface LinkInput {
  target: string;
  kind: 'wiki' | 'md' | 'embed';
}

export interface FileSnapshot {
  mtime: number;
  size: number;
  hash: string;
}

export interface SearchHit {
  path: string;
  title: string;
  chunkId: number;
  headingPath: string;
  text: string;
  score: number;
}

export interface StoreStatus {
  files: number;
  chunks: number;
  terms: number;
  journalMode: string;
  fingerprint: string;
}

/** 索引库的读写门面。所有写操作都在事务里，旧块删除同时维护 FTS 与 term_df。 */
export class IndexStore {
  private readonly fileByPath: StatementSync;
  private readonly insertFile: StatementSync;
  private readonly touchFileStmt: StatementSync;
  private readonly insertTrgm: StatementSync;
  private readonly deleteTrgm: StatementSync;
  private readonly chunksByFile: StatementSync;
  private readonly insertChunk: StatementSync;
  private readonly insertFts: StatementSync;
  private readonly deleteFts: StatementSync;
  private readonly deleteChunks: StatementSync;
  private readonly insertLink: StatementSync;
  private readonly deleteLinks: StatementSync;
  private readonly insertTag: StatementSync;
  private readonly deleteTags: StatementSync;
  private readonly deleteFileStmt: StatementSync;
  private readonly fileIdByPath: StatementSync;
  private readonly addDf: StatementSync;
  private readonly subDf: StatementSync;
  private readonly pruneDf: StatementSync;

  /**
   * 底层数据库连接（只读用途）。
   *
   * 给 `related-notes.ts` 用：那组查询（标签候选、正文候选、批量标签、出链、
   * 块词串）是独立的一组只读 SQL。每个都在这里开一个薄封装的话，
   * `store.ts` 会超过 400 行上限，而它们之间没有共享状态，直接吃 `db` 更干净。
   *
   * 用 getter 而不是公开字段：调用方拿到只读引用，不能替换连接。
   */
  get raw(): DatabaseSync {
    return this.db;
  }

  constructor(private readonly db: DatabaseSync) {
    this.fileByPath = db.prepare('SELECT id, mtime, size, hash FROM files WHERE path = ?');
    this.insertFile = db.prepare(
      'INSERT INTO files(path, note_id, kind, title, mtime, size, hash, frontmatter, summary, indexed_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    );
    this.touchFileStmt = db.prepare('UPDATE files SET mtime = ?, size = ? WHERE path = ?');
    this.insertTrgm = db.prepare('INSERT INTO files_trgm(rowid, path, title) VALUES(?,?,?)');
    this.deleteTrgm = db.prepare('DELETE FROM files_trgm WHERE rowid = ?');
    this.chunksByFile = db.prepare('SELECT id, seg FROM chunks WHERE file_id = ?');
    this.insertChunk = db.prepare(
      'INSERT INTO chunks(file_id, ord, heading_path, text, seg, start_line, end_line, char_len, has_code) VALUES(?,?,?,?,?,?,?,?,?)',
    );
    this.insertFts = db.prepare(
      'INSERT INTO chunks_fts(rowid, title_seg, heading_seg, seg) VALUES(?,?,?,?)',
    );
    this.deleteFts = db.prepare('DELETE FROM chunks_fts WHERE rowid = ?');
    this.deleteChunks = db.prepare('DELETE FROM chunks WHERE file_id = ?');
    this.insertLink = db.prepare(
      'INSERT INTO links(src_file, target, target_file, kind) VALUES(?,?,?,?)',
    );
    this.deleteLinks = db.prepare('DELETE FROM links WHERE src_file = ?');
    this.insertTag = db.prepare('INSERT INTO tags(file_id, tag) VALUES(?,?)');
    this.deleteTags = db.prepare('DELETE FROM tags WHERE file_id = ?');
    this.deleteFileStmt = db.prepare('DELETE FROM files WHERE id = ?');
    this.fileIdByPath = db.prepare('SELECT id FROM files WHERE path = ?');
    this.addDf = db.prepare(
      'INSERT INTO term_df(term, df) VALUES(?, 1) ON CONFLICT(term) DO UPDATE SET df = df + 1',
    );
    this.subDf = db.prepare('UPDATE term_df SET df = df - 1 WHERE term = ?');
    this.pruneDf = db.prepare('DELETE FROM term_df WHERE df <= 0');
  }

  private changeDf(seg: string, delta: 1 | -1): void {
    for (const term of new Set(seg.split(' ').filter(Boolean))) {
      if (delta === 1) this.addDf.run(term);
      else this.subDf.run(term);
    }
    if (delta === -1) this.pruneDf.run();
  }

  private removeRow(path: string): boolean {
    const row = this.fileByPath.get(path);
    if (!row) return false;
    const fileId = asNumber(row, 'id');
    for (const chunk of this.chunksByFile.all(fileId)) {
      this.deleteFts.run(asNumber(chunk, 'id'));
      this.changeDf(asText(chunk, 'seg'), -1);
    }
    this.deleteChunks.run(fileId);
    this.deleteLinks.run(fileId);
    this.deleteTags.run(fileId);
    this.deleteTrgm.run(fileId);
    this.deleteFileStmt.run(fileId);
    return true;
  }

  private transaction(run: () => void): void {
    this.db.exec('BEGIN');
    try {
      run();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getFile(path: string): FileSnapshot | undefined {
    const row = this.fileByPath.get(path);
    if (!row) return undefined;
    return {
      mtime: asNumber(row, 'mtime'),
      size: asNumber(row, 'size'),
      hash: asText(row, 'hash'),
    };
  }

  listFilePaths(): string[] {
    return this.db
      .prepare('SELECT path FROM files')
      .all()
      .map((row) => asText(row, 'path'));
  }

  touchFile(path: string, mtime: number, size: number): void {
    this.touchFileStmt.run(mtime, size, path);
  }

  /** 一个文件 = 一个事务：先删旧块（含 FTS 行与 term_df），再写新块。 */
  replaceFile(file: FileRecord, chunks: ChunkInput[], links: LinkInput[], tags: string[]): void {
    this.transaction(() => {
      this.removeRow(file.path);
      const inserted = this.insertFile.run(
        file.path,
        file.noteId,
        file.kind,
        file.title,
        file.mtime,
        file.size,
        file.hash,
        file.frontmatter,
        file.summary,
        Date.now(),
      );
      const fileId = Number(inserted.lastInsertRowid);
      this.insertTrgm.run(fileId, file.path, file.title);

      for (const chunk of chunks) {
        const result = this.insertChunk.run(
          fileId,
          chunk.ord,
          chunk.headingPath,
          chunk.text,
          chunk.seg,
          chunk.startLine,
          chunk.endLine,
          Array.from(chunk.text).length,
          chunk.hasCode ? 1 : 0,
        );
        this.insertFts.run(
          Number(result.lastInsertRowid),
          chunk.titleSeg,
          chunk.headingSeg,
          chunk.seg,
        );
        this.changeDf(chunk.seg, 1);
      }

      for (const link of links) {
        const direct =
          this.fileIdByPath.get(link.target) ?? this.fileIdByPath.get(`${link.target}.md`);
        this.insertLink.run(fileId, link.target, direct ? asNumber(direct, 'id') : null, link.kind);
      }
      for (const tag of new Set(tags)) this.insertTag.run(fileId, tag);
    });
  }

  deleteFile(path: string): boolean {
    let removed = false;
    this.transaction(() => {
      removed = this.removeRow(path);
    });
    return removed;
  }

  termDf(term: string): number {
    return asNumber(this.db.prepare('SELECT df FROM term_df WHERE term = ?').get(term), 'df');
  }

  /** 块级 OR 检索（IDX-01 原语）。可带范围（AI-12），见 `scope.ts`。 */
  search(query: string, limit = 20, scope?: SearchScope): SearchHit[] {
    return searchChunks(this.db, query, limit, scope);
  }

  /**
   * 全文检索并按文件聚合（RET-01）。
   *
   * 与 `search()` 的区别：
   * - 按文件聚合，一个文件只出一条，附「命中块数」与最多 3 条片段；
   * - 加分项：标题完全命中 +、文件名包含关键词 +（手册 08 的加分项）；
   * - 返回按最终分排序。
   */
  searchFiles(query: string, limit = 30, scope?: SearchScope): FileSearchHit[] {
    // 取比 limit 更多的块，聚合后仍能有足够多的文件。
    // 复用 `searchChunks`：范围过滤与「先排序取前 N 条再 JOIN」的性能约束只写在一处。
    const raw = searchChunks(this.db, query, Math.max(limit * 6, 120), scope);
    if (raw.length === 0) return [];
    const terms = segmentQuery(query);
    return aggregateByFile(raw, { query, terms }).slice(0, limit);
  }

  /**
   * 文件名模糊搜索（`files_trgm`）。
   *
   * 两字中文是 trigram 的下限：`tokenize='trigram'` 对长度 < 3 的串无法命中，
   * 因此长度不足 3 时降级为 `LIKE`（手册 08 已记录这个降级）。
   */
  searchFileNames(query: string, limit = 20): { path: string; title: string }[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const rows =
      trimmed.length >= 3
        ? this.db
            .prepare(
              `SELECT f.path AS path, f.title AS title
                 FROM files_trgm t
                 JOIN files f ON f.id = t.rowid
                WHERE files_trgm MATCH ?
                ORDER BY rank LIMIT ?`,
            )
            .all(`"${trimmed.replace(/"/g, '""')}"`, limit)
        : this.db
            .prepare(
              `SELECT path, title FROM files
                WHERE path LIKE ? ESCAPE '\\'
                ORDER BY length(path) LIMIT ?`,
            )
            .all(`%${trimmed.replace(/[%_\\]/g, (char) => `\\${char}`)}%`, limit);

    return rows.map((row) => ({ path: asText(row, 'path'), title: asText(row, 'title') }));
  }

  /** 列出所有文件路径（Cmd+P 首次打开时兜底，索引未就绪也能用）。 */
  listPaths(limit = 500): { path: string; title: string }[] {
    const rows = this.db.prepare('SELECT path, title FROM files ORDER BY path LIMIT ?').all(limit);
    return rows.map((row) => ({ path: asText(row, 'path'), title: asText(row, 'title') }));
  }

  // 反链与标签的 SQL 在 `graph.ts`（store.ts 有行数上限），这里只做薄封装。
  backlinks(path: string): BacklinkSource[] {
    return queryBacklinks(this.db, path);
  }
  chunksContaining(phrase: string, limit = 200): ChunkCandidate[] {
    return queryChunksContaining(this.db, phrase, limit);
  }
  tagsOf(path: string): string[] {
    return queryTagsOf(this.db, path);
  }
  allTags(limit = 500): { tag: string; count: number }[] {
    return queryAllTags(this.db, limit);
  }
  filesByTag(tag: string, limit = 200): { path: string; title: string }[] {
    return queryFilesByTag(this.db, tag, limit);
  }

  status(): StoreStatus {
    const count = (table: string): number =>
      asNumber(this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get(), 'n');
    return {
      files: count('files'),
      chunks: count('chunks'),
      terms: count('term_df'),
      journalMode: asText(this.db.prepare('PRAGMA journal_mode').get(), 'journal_mode'),
      fingerprint: runtimeFingerprint(this.db),
    };
  }

  checkpoint(): void {
    this.db.exec('PRAGMA wal_checkpoint(PASSIVE);');
  }
  close(): void {
    this.db.close();
  }
}
