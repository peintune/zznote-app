import { existsSync, renameSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

const SCHEMA_VERSION = 3;
const DDL = `
  CREATE TABLE conversations (
    id TEXT PRIMARY KEY NOT NULL,
    vault_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX conversations_vault ON conversations(vault_id, updated_at DESC);

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    status TEXT NOT NULL CHECK (status IN ('done', 'cancelled', 'failed')),
    content TEXT NOT NULL,
    scope_json TEXT,
    sources_json TEXT,
    meta_json TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_conv ON messages(conversation_id, id);
`;

const AGENT_TASK_DDL = `
  CREATE TABLE agent_runs (
    conversation_id TEXT PRIMARY KEY NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    id TEXT UNIQUE NOT NULL,
    question TEXT NOT NULL,
    scope_json TEXT NOT NULL,
    binding TEXT NOT NULL,
    checkpoint BLOB
  );
`;

const AGENT_DOCUMENT_DDL = `
  CREATE TABLE agent_documents (
    id TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    occurrence TEXT NOT NULL,
    title TEXT NOT NULL,
    markdown TEXT NOT NULL,
    formats TEXT NOT NULL,
    UNIQUE (conversation_id, occurrence)
  );
  CREATE TABLE agent_document_files (
    document_id TEXT NOT NULL REFERENCES agent_documents(id) ON DELETE CASCADE,
    format TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (document_id, format)
  );
`;

export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (cause) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // SQLite 有时会在写入失败时自行回滚，保留最初的错误。
    }
    throw cause;
  }
}

class CorruptConversationDatabase extends Error {}

function isCorrupt(cause: unknown): boolean {
  if (cause instanceof CorruptConversationDatabase) return true;
  if (!(cause instanceof Error) || !('errcode' in cause) || typeof cause.errcode !== 'number') {
    return false;
  }
  // 屏蔽扩展错误码的高位，只把 SQLITE_CORRUPT / SQLITE_NOTADB 视为损坏。
  const primaryCode = cause.errcode & 0xff;
  return primaryCode === 11 || primaryCode === 26;
}

function openDatabase(filename: string): DatabaseSync {
  const db = new DatabaseSync(filename, { enableForeignKeyConstraints: true });
  try {
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (typeof version !== 'number' || version < 0 || version > SCHEMA_VERSION) {
      throw new Error('Unknown schema version');
    }
    if (db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') {
      throw new CorruptConversationDatabase();
    }

    // 回滚日志提交后即删除，避免 WAL 长期保留已删除的消息。
    const journal = db.prepare('PRAGMA journal_mode = DELETE').get()?.journal_mode;
    if (journal !== 'delete' && filename !== ':memory:') throw new Error('Unknown journal mode');
    db.exec('PRAGMA secure_delete = ON');
    if (version !== SCHEMA_VERSION) {
      transaction(db, () =>
        db.exec(`${version === 0 ? DDL : ''}${version < 2 ? AGENT_TASK_DDL : ''}${AGENT_DOCUMENT_DDL}
        PRAGMA user_version = ${SCHEMA_VERSION}`),
      );
    }
    return db;
  } catch (cause) {
    db.close();
    throw cause;
  }
}

function preserveCorruptDatabase(filename: string): void {
  let timestamp = Date.now();
  let backup = `${filename}.corrupt-${timestamp}`;
  while (existsSync(backup)) {
    timestamp += 1;
    backup = `${filename}.corrupt-${timestamp}`;
  }
  for (const suffix of ['-journal', '-wal', '-shm']) {
    if (existsSync(`${filename}${suffix}`)) {
      renameSync(`${filename}${suffix}`, `${backup}${suffix}`);
    }
  }
  renameSync(filename, backup);
}

/** 损坏时保留原库。权限、被锁和未知版本等错误交给调用方处理。 */
export function openConversationDatabase(filename: string): {
  db: DatabaseSync;
  recovered: boolean;
} {
  try {
    try {
      return { db: openDatabase(filename), recovered: false };
    } catch (cause) {
      if (!isCorrupt(cause) || filename === ':memory:') throw cause;
      preserveCorruptDatabase(filename);
      return { db: openDatabase(filename), recovered: true };
    }
  } catch (cause) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, '无法打开问答会话存储', cause);
  }
}
