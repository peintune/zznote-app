/**
 * 反链与标签的 SQL 层（ED-05）。
 *
 * 与 `mentions.test.ts` 分工：那边测纯判断，这边测「真的能从 SQLite 里查出来」。
 * 两块都必要——`LIKE` 的转义、主名匹配的 SQL 条件、标签聚合的 `GROUP BY`，
 * 这些只有接真库才验证得了。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openIndexDatabase } from '../src/schema';
import { segment } from '../src/segment';
import { IndexStore, type ChunkInput, type FileRecord } from '../src/store';

const roots: string[] = [];

function store(): IndexStore {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-links-'));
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
    hash: `h-${Math.random()}`,
    frontmatter: null,
    summary: null,
    ...overrides,
  };
}

function chunk(text: string, startLine = 1, ord = 0): ChunkInput {
  return {
    ord,
    headingPath: '',
    text,
    seg: segment(text),
    titleSeg: segment('标题'),
    headingSeg: '',
    startLine,
    endLine: startLine + 1,
    hasCode: false,
  };
}

describe('backlinks', () => {
  it('三种写法都算指向同一篇（[[名]] / [[名.md]] / [[目录/名]]）', () => {
    const db = store();
    db.replaceFile(file({ path: '甲.md', title: '甲' }), [], [], []);
    db.replaceFile(file({ path: '乙.md', title: '乙' }), [], [], []);
    db.replaceFile(file({ path: '丙.md', title: '丙' }), [], [], []);
    db.replaceFile(file({ path: '目标.md', title: '目标' }), [], [], []);

    db.replaceFile(
      file({ path: '甲.md', title: '甲' }),
      [],
      [{ target: '目标', kind: 'wiki' }],
      [],
    );
    db.replaceFile(
      file({ path: '乙.md', title: '乙' }),
      [],
      [{ target: '目标.md', kind: 'wiki' }],
      [],
    );
    db.replaceFile(
      file({ path: '丙.md', title: '丙' }),
      [],
      [{ target: '目录/目标', kind: 'md' }],
      [],
    );

    const sources = db.backlinks('目标.md');
    expect(sources.map((item) => item.path).sort()).toEqual(['丙.md', '乙.md', '甲.md']);
    expect(sources.every((item) => item.title.length > 0)).toBe(true);
  });

  it('指向别人的链接不算反链', () => {
    const db = store();
    db.replaceFile(file({ path: '目标.md', title: '目标' }), [], [], []);
    db.replaceFile(
      file({ path: '甲.md', title: '甲' }),
      [],
      [{ target: '别的笔记', kind: 'wiki' }],
      [],
    );
    expect(db.backlinks('目标.md')).toEqual([]);
  });

  it('同名不同目录的文件不会互相误判', () => {
    const db = store();
    db.replaceFile(file({ path: '目标.md', title: '目标' }), [], [], []);
    db.replaceFile(
      file({ path: '某目录/目标.md', title: '另一篇目标' }),
      [],
      [{ target: '目标', kind: 'wiki' }],
      [],
    );
    // `[[目标]]` 按主名匹配，两篇都叫「目标」——这是 Obsidian 的行为（歧义由用户解决）。
    const sources = db.backlinks('目标.md');
    expect(sources.map((item) => item.path)).toEqual(['某目录/目标.md']);
  });
});

describe('chunksContaining', () => {
  it('按子串命中块，并返回起始行号', () => {
    const db = store();
    db.replaceFile(
      file({ path: 'a.md', title: 'a' }),
      [{ ...chunk('这里提到了目标笔记', 7), ord: 0 }],
      [],
      [],
    );
    const found = db.chunksContaining('目标笔记');
    expect(found).toHaveLength(1);
    expect(found[0]!.path).toBe('a.md');
    expect(found[0]!.startLine).toBe(7);
  });

  it('LIKE 通配符被转义（% 与 _ 当字面量）', () => {
    const db = store();
    db.replaceFile(file({ path: 'a.md', title: 'a' }), [chunk('100% 完成')], [], []);
    db.replaceFile(file({ path: 'b.md', title: 'b' }), [chunk('100 完成')], [], []);

    // `%` 若不转义会匹配任意串，两个文件都会被命中。
    const found = db.chunksContaining('100%');
    expect(found.map((item) => item.path)).toEqual(['a.md']);
  });

  it('空短语返回空', () => {
    const db = store();
    db.replaceFile(file({ path: 'a.md' }), [chunk('内容')], [], []);
    expect(db.chunksContaining('   ')).toEqual([]);
  });
});

describe('标签', () => {
  it('tagsOf / allTags / filesByTag', () => {
    const db = store();
    db.replaceFile(file({ path: 'a.md', title: 'a' }), [], [], ['项目/甲', '读书']);
    db.replaceFile(file({ path: 'b.md', title: 'b' }), [], [], ['读书']);

    expect(db.tagsOf('a.md')).toEqual(['读书', '项目/甲']);
    expect(db.allTags()).toEqual([
      { tag: '读书', count: 2 },
      { tag: '项目/甲', count: 1 },
    ]);
    expect(db.filesByTag('读书').map((item) => item.path)).toEqual(['a.md', 'b.md']);
  });

  it('重新索引会替换旧标签（不会累积）', () => {
    const db = store();
    db.replaceFile(file({ path: 'a.md', title: 'a' }), [], [], ['旧标签']);
    db.replaceFile(file({ path: 'a.md', title: 'a', hash: 'h2' }), [], [], ['新标签']);

    expect(db.tagsOf('a.md')).toEqual(['新标签']);
    expect(db.allTags().map((item) => item.tag)).toEqual(['新标签']);
  });

  it('删除文件后标签一起消失', () => {
    const db = store();
    db.replaceFile(file({ path: 'a.md' }), [], [], ['标签']);
    db.deleteFile('a.md');
    expect(db.allTags()).toEqual([]);
  });
});
