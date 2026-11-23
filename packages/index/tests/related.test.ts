/**
 * 相关笔记的候选集查询（AI-07）。
 *
 * 这一层的职责是「把全库缩到几十条交给打分函数」，所以测试重点是**召回**：
 * 该进来的必须进来（同主题的笔记不能漏），不该进来的不占位。
 *
 * 打分逻辑在 `packages/ai` 的 `organize-related.test.ts`，这里不重复。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openIndexDatabase } from '../src/schema';
import {
  candidatesByTag,
  candidatesByTerms,
  chunkSegmentsOf,
  outLinksOf,
  tagsOfMany,
} from '../src/related';

let db: DatabaseSync;
let root: string;

/**
 * 造一个最小索引：直接写表，不走 indexer（那要扫磁盘）。
 *
 * 用 `openIndexDatabase` 而不是内存库：DDL 只在那里执行（`createSchema` 是内部的），
 * 而且真实路径能顺带验证「文件不存在时自动建库」。
 */
async function setup(): Promise<void> {
  root = mkdtempSync(path.join(os.tmpdir(), 'zzidx-'));
  db = openIndexDatabase(root).db;

  const insertFile = db.prepare(
    'INSERT INTO files(path, note_id, kind, title, mtime, size, hash, frontmatter, summary, indexed_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  );
  const insertTag = db.prepare('INSERT INTO tags(file_id, tag) VALUES(?,?)');
  const insertLink = db.prepare(
    'INSERT INTO links(src_file, target, target_file, kind) VALUES(?,?,?,?)',
  );
  const insertChunk = db.prepare(
    'INSERT INTO chunks(file_id, ord, heading_path, text, seg, start_line, end_line, char_len, has_code) VALUES(?,?,?,?,?,?,?,?,?)',
  );
  const insertFts = db.prepare(
    'INSERT INTO chunks_fts(rowid, title_seg, heading_seg, seg) VALUES(?,?,?,?)',
  );

  const files = [
    { path: 'a.md', title: '检索算法', tags: ['检索'], seg: ['检索 算法 词频'] },
    { path: 'b.md', title: '倒排索引', tags: ['检索'], seg: ['倒排 索引 检索 词频'] },
    { path: 'c.md', title: '键盘', tags: ['开箱'], seg: ['键盘 手感 打字'] },
    { path: 'd.md', title: '笔记', tags: [], seg: ['生活 杂记'] },
    { path: 'e.html', title: '网页快照', tags: ['检索'], seg: ['倒排 索引 导航'] },
  ];
  for (const file of files) {
    const kind = file.path.endsWith('.html') ? 'html' : 'md';
    insertFile.run(file.path, null, kind, file.title, 0, 0, '', '', null, 0);
    const id = Number(db.prepare('SELECT id FROM files WHERE path = ?').get(file.path)?.['id']);
    for (const tag of file.tags) insertTag.run(id, tag);
    insertChunk.run(id, 0, '', file.seg.join(' '), file.seg.join(' '), 1, 1, 10, 0);
    const rowid = Number(db.prepare('SELECT last_insert_rowid() AS r')!.get()?.['r']);
    insertFts.run(rowid, '', '', file.seg.join(' '));
  }
  insertLink.run(1, 'c', null, 'wiki');
}

beforeEach(async () => {
  await setup();
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe('candidatesByTag', () => {
  it('同一标签的其它笔记会出现', () => {
    const rows = candidatesByTag(db, ['检索'], 'a.md', 40);
    expect(rows.map((row) => row.path)).toEqual(['b.md']);
  });

  it('排除自己', () => {
    const rows = candidatesByTag(db, ['检索'], 'b.md', 40);
    expect(rows.some((row) => row.path === 'b.md')).toBe(false);
  });

  it('没有共同标签时返回空', () => {
    expect(candidatesByTag(db, [], 'a.md', 40)).toEqual([]);
    expect(candidatesByTag(db, ['不存在的标签'], 'a.md', 40)).toEqual([]);
  });
});

describe('candidatesByTerms', () => {
  it('命中正文词的笔记会出现，并按命中块数排序', () => {
    const rows = candidatesByTerms(db, ['倒排', '索引'], 'a.md', 40);
    expect(rows.map((row) => row.path)).toEqual(['b.md']);
  });

  it('不相关的笔记不会出现', () => {
    const rows = candidatesByTerms(db, ['倒排'], 'a.md', 40);
    expect(rows.some((row) => row.path === 'c.md')).toBe(false);
  });

  it('词里有 FTS 特殊字符时不抛异常（退化为空结果）', () => {
    // 用户笔记里可能出现引号、括号；不能让整个面板挂掉。
    expect(() => candidatesByTerms(db, ['"未闭合'], 'a.md', 40)).not.toThrow();
  });

  it('空词表返回空', () => {
    expect(candidatesByTerms(db, [], 'a.md', 40)).toEqual([]);
  });
});

describe('tagsOfMany / outLinksOf / chunkSegmentsOf', () => {
  it('批量取标签', () => {
    const map = tagsOfMany(db, ['a.md', 'c.md', 'd.md']);
    expect(map.get('a.md')).toEqual(['检索']);
    expect(map.get('c.md')).toEqual(['开箱']);
    expect(map.get('d.md')).toBeUndefined();
  });

  it('取不到时返回空 Map', () => {
    expect(tagsOfMany(db, []).size).toBe(0);
  });

  it('出链返回原文（不做路径归一）', () => {
    // a.md 有一条 target='c' 的链接：原文形态保留，由调用方 normalize。
    expect(outLinksOf(db, 'a.md')).toEqual(['c']);
    expect(outLinksOf(db, 'c.md')).toEqual([]);
  });

  it('取块的分词串（用于算本文件高频词）', () => {
    const segments = chunkSegmentsOf(db, 'a.md');
    expect(segments).toHaveLength(1);
    expect(segments[0]).toContain('检索');
  });
});
