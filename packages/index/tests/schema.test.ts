import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import { SCHEMA_VERSION, indexDbPath, openIndexDatabase, runtimeFingerprint } from '../src/schema';
import { SEGMENT_VERSION } from '../src/segment';

const roots: string[] = [];

function vault(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-schema-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('openIndexDatabase', () => {
  it('索引库固定在 .zznote/index.sqlite', () => {
    const root = vault();
    expect(indexDbPath(root)).toBe(path.join(root, '.zznote', 'index.sqlite'));
  });

  it('首次建库：WAL、user_version、全部表与运行时指纹', () => {
    const root = vault();
    const opened = openIndexDatabase(root);
    try {
      expect(opened.rebuilt).toBe(true);
      expect(opened.reason).toBe('fresh');
      expect(existsSync(indexDbPath(root))).toBe(true);
      const version = opened.db.prepare('PRAGMA user_version').get();
      expect(version?.user_version).toBe(SCHEMA_VERSION);
      expect(opened.db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
      const tables = opened.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((row) => row.name);
      for (const name of [
        'files',
        'chunks',
        'chunks_fts',
        'files_trgm',
        'links',
        'tags',
        'term_df',
        'meta',
      ]) {
        expect(tables).toContain(name);
      }
      expect(opened.fingerprint).toContain(`schema:${SCHEMA_VERSION}`);
      expect(opened.fingerprint).toContain(`segment:${SEGMENT_VERSION}`);
      expect(opened.fingerprint).toContain('icu:');
      expect(opened.fingerprint).toContain('sqlite:3.');
      expect(opened.fingerprint).toContain('runtime:');
    } finally {
      opened.db.close();
    }
  });

  it('版本与指纹一致时复用，不重建', () => {
    const root = vault();
    const first = openIndexDatabase(root);
    first.db.exec("INSERT INTO files(path, kind) VALUES('a.md', 'md')");
    first.db.close();
    const second = openIndexDatabase(root);
    try {
      expect(second.rebuilt).toBe(false);
      expect(second.reason).toBe('reuse');
      expect(second.db.prepare('SELECT count(*) AS n FROM files').get()?.n).toBe(1);
    } finally {
      second.db.close();
    }
  });

  it('user_version 不一致时删库重建', () => {
    const root = vault();
    const first = openIndexDatabase(root);
    first.db.exec("INSERT INTO files(path, kind) VALUES('a.md', 'md')");
    first.db.exec('PRAGMA user_version = 999');
    first.db.close();
    const second = openIndexDatabase(root);
    try {
      expect(second.reason).toBe('version');
      expect(second.rebuilt).toBe(true);
      expect(second.db.prepare('SELECT count(*) AS n FROM files').get()?.n).toBe(0);
    } finally {
      second.db.close();
    }
  });

  it('运行时指纹不一致（模拟跨 SQLite/ICU 版本）时删库重建', () => {
    const root = vault();
    const first = openIndexDatabase(root);
    first.db.exec("INSERT INTO files(path, kind) VALUES('a.md', 'md')");
    first.db.exec("UPDATE meta SET value = 'stale' WHERE key = 'fingerprint'");
    first.db.close();
    const second = openIndexDatabase(root);
    try {
      expect(second.reason).toBe('fingerprint');
      expect(second.db.prepare('SELECT count(*) AS n FROM files').get()?.n).toBe(0);
    } finally {
      second.db.close();
    }
  });

  it('损坏的库与残留 WAL/SHM 都能自愈', () => {
    const root = vault();
    const first = openIndexDatabase(root);
    first.db.close();
    writeFileSync(indexDbPath(root), 'not a sqlite database');
    const corrupt = openIndexDatabase(root);
    try {
      expect(corrupt.reason).toBe('corrupt');
      expect(corrupt.rebuilt).toBe(true);
    } finally {
      corrupt.db.close();
    }

    rmSync(indexDbPath(root), { force: true });
    writeFileSync(`${indexDbPath(root)}-wal`, 'stale wal');
    writeFileSync(`${indexDbPath(root)}-shm`, 'stale shm');
    const fresh = openIndexDatabase(root);
    try {
      expect(fresh.reason).toBe('fresh');
      expect(fresh.rebuilt).toBe(true);
      expect(fresh.db.prepare('SELECT count(*) AS n FROM files').get()?.n).toBe(0);
    } finally {
      fresh.db.close();
    }
  });
});

describe('runtimeFingerprint', () => {
  it('内存库上也能算出指纹，不含任何用户数据', () => {
    const db = new DatabaseSync(':memory:');
    try {
      const fingerprint = runtimeFingerprint(db);
      expect(fingerprint).toContain('sqlite:');
      expect(fingerprint).not.toContain('/Users/');
    } finally {
      db.close();
    }
  });
});
