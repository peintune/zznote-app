/**
 * 反链编排（ED-05）：粗筛 + 回原文精确判定。
 *
 * E2E 抓到过两个真实问题，这里都固化成用例：
 * 1. 切块会剥掉 `[[链接]]`，导致「已链接」被误判成「纯文本提及」；
 * 2. 切块会剥掉围栏标记，导致代码块里的名字被算作提及。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { collectBacklinks, createBodyReader } from '../src/backlinks';
import { openIndexDatabase } from '../src/schema';
import { segment } from '../src/segment';
import { IndexStore, type ChunkInput, type FileRecord } from '../src/store';

const roots: string[] = [];

function store(): IndexStore {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-bl-'));
  roots.push(root);
  return new IndexStore(openIndexDatabase(root).db);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function file(path: string): FileRecord {
  return {
    path,
    noteId: null,
    kind: 'md',
    title: path,
    mtime: 1,
    size: 1,
    hash: `h-${path}`,
    frontmatter: null,
    summary: null,
  };
}

function chunk(text: string): ChunkInput {
  return {
    ord: 0,
    headingPath: '',
    text,
    seg: segment(text),
    titleSeg: '',
    headingSeg: '',
    startLine: 1,
    endLine: 2,
    hasCode: false,
  };
}

/** 从内存字典造一个 `BodyReader`，避免真写文件。 */
function readerOf(bodies: Record<string, string>) {
  return async (relPath: string): Promise<string | null> => bodies[relPath] ?? null;
}

describe('collectBacklinks', () => {
  it('已链接的文件只出现在 linked，不重复算作提而未链', async () => {
    const db = store();
    db.replaceFile(file('目标.md'), [], [], []);
    // 注意：这里的块文本是「降噪后」的（`[[目标]]` 已被剥成 `目标`），
    // 这正是切块的真实产物，也是第一版误判的根源。
    db.replaceFile(file('a.md'), [chunk('见 目标 一文')], [{ target: '目标', kind: 'wiki' }], []);
    db.replaceFile(file('b.md'), [chunk('目标 这件事要讨论')], [], []);

    const result = await collectBacklinks(
      db,
      readerOf({
        // 原文里 a.md 是 `[[目标]]`（已链接），b.md 是纯文本。
        'a.md': '见 [[目标]] 一文',
        'b.md': '目标 这件事要讨论',
      }),
      '目标.md',
      ['目标'],
    );

    expect(result.linked.map((item) => item.path)).toEqual(['a.md']);
    expect(result.mentioned.map((item) => item.path)).toEqual(['b.md']);
    expect(result.mentioned[0]!.kind).toBe('text');
  });

  it('代码块里的名字不算提及（回原文判定才能做到）', async () => {
    const db = store();
    db.replaceFile(file('目标.md'), [], [], []);
    db.replaceFile(file('c.md'), [chunk('目标')], [], []);

    const result = await collectBacklinks(db, readerOf({ 'c.md': '```\n目标\n```\n' }), '目标.md', [
      '目标',
    ]);

    expect(result.mentioned).toEqual([]);
  });

  it('自己提到自己不算反链', async () => {
    const db = store();
    db.replaceFile(file('目标.md'), [chunk('目标 在这篇里出现')], [], []);

    const result = await collectBacklinks(db, readerOf({ '目标.md': '目标' }), '目标.md', ['目标']);

    expect(result.mentioned).toEqual([]);
  });

  it('没有短语时只返回已链接那一半', async () => {
    const db = store();
    db.replaceFile(file('目标.md'), [], [], []);
    db.replaceFile(file('a.md'), [], [{ target: '目标', kind: 'wiki' }], []);

    const result = await collectBacklinks(db, readerOf({}), '目标.md', []);

    expect(result.linked).toHaveLength(1);
    expect(result.mentioned).toEqual([]);
  });

  it('读不到原文的文件被跳过，不抛错', async () => {
    const db = store();
    db.replaceFile(file('目标.md'), [], [], []);
    db.replaceFile(file('gone.md'), [chunk('目标')], [], []);

    // 模拟「索引里有、磁盘上已删」的短暂窗口。
    const result = await collectBacklinks(db, readerOf({}), '目标.md', ['目标']);

    expect(result.mentioned).toEqual([]);
  });
});

describe('createBodyReader', () => {
  it('读真实文件并去掉 frontmatter（行号才能对齐正文）', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-reader-'));
    roots.push(root);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path.join(root, 'a.md'), '---\ntitle: 甲\n---\n# 正文\n', 'utf8');

    const body = await createBodyReader(root)('a.md');
    expect(body).toBe('# 正文\n');
  });

  it('文件不存在返回 null', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-reader-'));
    roots.push(root);
    expect(await createBodyReader(root)('missing.md')).toBeNull();
  });

  it('路径越界返回 null（不抛错、不读库外文件）', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-reader-'));
    roots.push(root);
    expect(await createBodyReader(root)('../../etc/passwd')).toBeNull();
  });
});
