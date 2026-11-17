import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openIndexDatabase } from '../src/schema';
import { segment } from '../src/segment';
import { IndexStore, type ChunkInput, type FileRecord } from '../src/store';

const roots: string[] = [];

function store(): IndexStore {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-store-'));
  roots.push(root);
  return new IndexStore(openIndexDatabase(root).db);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function file(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    path: 'a.md',
    noteId: null,
    kind: 'md',
    title: 'a',
    mtime: 1,
    size: 10,
    hash: 'h1',
    frontmatter: null,
    summary: null,
    ...overrides,
  };
}

function chunk(text: string, ord = 0): ChunkInput {
  return {
    ord,
    headingPath: '章 > 节',
    text,
    seg: segment(text),
    titleSeg: segment('a'),
    headingSeg: segment('章 节'),
    startLine: 1,
    endLine: 3,
    hasCode: false,
  };
}

describe('IndexStore 单文件事务', () => {
  it('写入文件、块、FTS、链接、标签与 term_df', () => {
    const db = store();
    try {
      db.replaceFile(
        file(),
        [chunk('量子计算与知识图谱'), chunk('BM25 检索', 1)],
        [
          { target: 'b', kind: 'wiki' },
          { target: 'b.md', kind: 'md' },
        ],
        ['ai', 'ai', '读书'],
      );
      expect(db.status()).toMatchObject({ files: 1, chunks: 2 });
      expect(db.status().terms).toBeGreaterThan(0);
      expect(db.getFile('a.md')).toEqual({ mtime: 1, size: 10, hash: 'h1' });
      expect(db.listFilePaths()).toEqual(['a.md']);
      expect(db.search('量子')).toHaveLength(1);
      expect(db.search('BM25')[0]?.headingPath).toBe('章 > 节');
      expect(db.search('BM25')[0]?.text).toBe('BM25 检索');
      expect(db.search('BM25')[0]?.score).toBeLessThan(0);
      expect(db.termDf('量子')).toBe(1);
      expect(db.termDf('不存在')).toBe(0);
    } finally {
      db.close();
    }
  });

  it('replaceFile 会删旧块：FTS 不再命中旧词，term_df 归零', () => {
    const db = store();
    try {
      db.replaceFile(file({ hash: 'h1' }), [chunk('量子计算')], [], []);
      expect(db.search('量子')).toHaveLength(1);
      db.replaceFile(file({ hash: 'h2', mtime: 2 }), [chunk('知识图谱')], [], []);
      expect(db.status().chunks).toBe(1);
      expect(db.search('量子')).toHaveLength(0);
      expect(db.search('知识图谱')).toHaveLength(1);
      expect(db.termDf('量子')).toBe(0);
      expect(db.termDf('知识')).toBe(1);
    } finally {
      db.close();
    }
  });

  it('deleteFile 清理全部派生表，重复删除返回 false', () => {
    const db = store();
    try {
      db.replaceFile(file(), [chunk('量子计算')], [{ target: 'b', kind: 'wiki' }], ['ai']);
      expect(db.deleteFile('a.md')).toBe(true);
      expect(db.deleteFile('a.md')).toBe(false);
      expect(db.status()).toMatchObject({ files: 0, chunks: 0, terms: 0 });
      expect(db.search('量子')).toHaveLength(0);
      expect(db.getFile('a.md')).toBeUndefined();
      expect(db.listFilePaths()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('touchFile 只更新 mtime/size；空查询不产生 FTS 语句', () => {
    const db = store();
    try {
      db.replaceFile(file(), [chunk('量子计算')], [], []);
      db.touchFile('a.md', 42, 99);
      expect(db.getFile('a.md')).toEqual({ mtime: 42, size: 99, hash: 'h1' });
      expect(db.search('')).toEqual([]);
      expect(db.search('的 与 在')).toEqual([]);
      expect(db.search('量子', 0)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('写入中途失败会回滚，已有数据保持完整', () => {
    const db = store();
    try {
      db.replaceFile(file(), [chunk('量子计算')], [], []);
      const raw = Reflect.get(db, 'db') as { exec(sql: string): void; close(): void };
      raw.exec('DROP TABLE tags');
      expect(() => db.replaceFile(file({ path: 'b.md' }), [], [], ['ai'])).toThrow();
      expect(db.status().files).toBe(1);
      expect(db.listFilePaths()).toEqual(['a.md']);
      raw.exec('CREATE TABLE tags (file_id INTEGER NOT NULL, tag TEXT NOT NULL)');
    } finally {
      db.close();
    }
  });

  it('contentless_delete=1 允许 DELETE 但不允许整行 UPDATE（ADR 0008）', () => {
    const db = store();
    try {
      db.replaceFile(file(), [chunk('量子计算')], [], []);
      const raw = Reflect.get(db, 'db') as { exec(sql: string): void };
      expect(() => raw.exec("UPDATE chunks_fts SET seg = 'x' WHERE rowid = 1")).toThrow();
      raw.exec('DELETE FROM chunks_fts WHERE rowid = 1');
      expect(db.search('量子')).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
