import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SEGMENT_VERSION } from './segment';

/** 手册 03：schema 版本存在 PRAGMA user_version，不一致直接删库重建。 */
export const SCHEMA_VERSION = 1;
export const INDEX_DB_NAME = 'index.sqlite';
const CHUNK_VERSION = 2;

export type RebuildReason = 'fresh' | 'version' | 'fingerprint' | 'corrupt';

export interface OpenedIndex {
  db: DatabaseSync;
  /** true 表示新建/重建，调用方必须做一次全量重建。 */
  rebuilt: boolean;
  reason: RebuildReason | 'reuse';
  fingerprint: string;
}

export function indexDbPath(vaultRoot: string): string {
  return path.join(vaultRoot, '.zznote', INDEX_DB_NAME);
}

/**
 * 运行时指纹（ADR 0008 决定 6）：SQLite 小版本、ICU / Unicode 版本、分词版本、
 * 运行时来源。宿主 Node 22 与 Electron 内置 Node 24 的 SQLite 不同，
 * 跨运行时复用同一份索引会触发重建 —— 索引不是数据源，宁可重建。
 */
export function runtimeFingerprint(db: DatabaseSync): string {
  const row = db.prepare('select sqlite_version() as v').get();
  const versions = process.versions as Record<string, string | undefined>;
  const sqlite = typeof row?.v === 'string' ? row.v : 'unknown';
  return [
    `schema:${SCHEMA_VERSION}`,
    `segment:${SEGMENT_VERSION}`,
    `chunk:${CHUNK_VERSION}`,
    `icu:${versions.icu ?? 'unknown'}`,
    `unicode:${versions.unicode ?? 'unknown'}`,
    `sqlite:${sqlite}`,
    `runtime:${versions.electron ? 'electron' : 'node'}`,
  ].join('|');
}

/** 只删索引库自身与 WAL/SHM，绝不碰笔记库里的用户文件。 */
function removeIndexFiles(dbPath: string): void {
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    rmSync(file, { force: true });
  }
}

const DDL = `
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  path TEXT UNIQUE NOT NULL,
  note_id TEXT,
  kind TEXT NOT NULL,
  title TEXT,
  mtime INTEGER,
  size INTEGER,
  hash TEXT,
  frontmatter TEXT,
  summary TEXT,
  indexed_at INTEGER
);
CREATE INDEX files_note_id ON files(note_id);
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  heading_path TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  seg TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  char_len INTEGER NOT NULL,
  has_code INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX chunks_file ON chunks(file_id, ord);
-- ADR 0008：纯 content='' 不支持 DELETE/UPDATE；contentless_delete=1 实测可删。
-- 片段与高亮只从 chunks.text 生成（FTS5 snippet()/highlight() 返回 null）。
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  title_seg, heading_seg, seg,
  content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE files_trgm USING fts5(path, title, tokenize='trigram');
CREATE TABLE links (
  src_file INTEGER NOT NULL,
  target TEXT NOT NULL,
  target_file INTEGER,
  kind TEXT NOT NULL
);
CREATE INDEX links_src ON links(src_file);
CREATE INDEX links_target ON links(target);
CREATE TABLE tags (file_id INTEGER NOT NULL, tag TEXT NOT NULL);
CREATE INDEX tags_tag ON tags(tag);
CREATE TABLE term_df (term TEXT PRIMARY KEY, df INTEGER NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

function createIndex(db: DatabaseSync, fingerprint: string): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  db.exec(DDL);
  db.prepare("INSERT INTO meta(key, value) VALUES('fingerprint', ?)").run(fingerprint);
}

/**
 * 打开（必要时重建）索引库。只在 `.zznote/` 下写文件。
 * 数据库文件被外部删掉时，调用方 ensureOpen() 再走一次即可自动重建。
 */
export function openIndexDatabase(vaultRoot: string): OpenedIndex {
  const dbPath = indexDbPath(vaultRoot);
  mkdirSync(path.dirname(dbPath), { recursive: true });
  // 库被外部删掉但 WAL/SHM 还在时，残留的 WAL 会污染新库，先清掉。
  if (!existsSync(dbPath)) removeIndexFiles(dbPath);

  let reason: RebuildReason = 'fresh';
  if (existsSync(dbPath)) {
    let existing: DatabaseSync | undefined;
    try {
      existing = new DatabaseSync(dbPath);
      const userVersion = existing.prepare('PRAGMA user_version').get();
      const stored = existing.prepare("SELECT value FROM meta WHERE key = 'fingerprint'").get();
      const fingerprint = runtimeFingerprint(existing);
      if (
        typeof userVersion?.user_version === 'number' &&
        userVersion.user_version === SCHEMA_VERSION
      ) {
        if (typeof stored?.value === 'string' && stored.value === fingerprint) {
          return { db: existing, rebuilt: false, reason: 'reuse', fingerprint };
        }
        reason = 'fingerprint';
      } else {
        reason = 'version';
      }
      existing.close();
      existing = undefined;
    } catch {
      existing?.close();
      reason = 'corrupt';
    }
    removeIndexFiles(dbPath);
  }

  const db = new DatabaseSync(dbPath);
  const fingerprint = runtimeFingerprint(db);
  createIndex(db, fingerprint);
  return { db, rebuilt: true, reason, fingerprint };
}
