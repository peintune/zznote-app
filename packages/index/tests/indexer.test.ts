import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import { VaultIndexer, kindOf, type IndexProgress } from '../src/indexer';
import { indexDbPath } from '../src/schema';

const roots: string[] = [];
const openIndexers: VaultIndexer[] = [];

function vault(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-indexer-'));
  roots.push(root);
  return root;
}

function indexer(
  root: string,
  options: Omit<ConstructorParameters<typeof VaultIndexer>[0], 'vaultRoot'> = {},
): VaultIndexer {
  const instance = new VaultIndexer({ vaultRoot: root, ...options });
  openIndexers.push(instance);
  return instance;
}

afterEach(() => {
  for (const instance of openIndexers.splice(0)) instance.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function query(root: string, sql: string): Record<string, unknown>[] {
  const db = new DatabaseSync(indexDbPath(root), { readOnly: true });
  try {
    return db.prepare(sql).all() as Record<string, unknown>[];
  } finally {
    db.close();
  }
}

describe('kindOf', () => {
  it('覆盖手册 03 的全部 files.kind 分类', () => {
    expect(kindOf('a.md')).toBe('md');
    expect(kindOf('a.markdown')).toBe('md');
    expect(kindOf('a.html')).toBe('html');
    expect(kindOf('a.txt')).toBe('text');
    expect(kindOf('a.csv')).toBe('text');
    expect(kindOf('a.ts')).toBe('code');
    expect(kindOf('a.pdf')).toBe('pdf');
    expect(kindOf('a.docx')).toBe('docx');
    expect(kindOf('a.png')).toBe('image');
    expect(kindOf('a.mp3')).toBe('audio');
    expect(kindOf('a.mp4')).toBe('video');
    expect(kindOf('a.unknown')).toBe('other');
    expect(kindOf('A.MD')).toBe('md');
  });
});

describe('VaultIndexer 全量与增量', () => {
  it('忽略点目录、node_modules 与符号链接；二进制只登记文件行', async () => {
    const root = vault();
    writeFileSync(path.join(root, 'note.md'), '# 标题\n\n智慧芽专利检索系统支持 BM25。\n');
    mkdirSync(path.join(root, '.zznote'), { recursive: true });
    writeFileSync(path.join(root, '.zznote', 'config.json'), '{}');
    mkdirSync(path.join(root, '.hidden'), { recursive: true });
    writeFileSync(path.join(root, '.hidden', 'secret.md'), 'secret');
    mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(path.join(root, 'node_modules', 'pkg', 'readme.md'), 'dep');
    writeFileSync(path.join(root, 'photo.png'), 'binary-ish');
    writeFileSync(path.join(root, 'outside.md'), 'outside');
    symlinkSync(path.join(root, 'outside.md'), path.join(root, 'linked.md'));

    const progress: IndexProgress[] = [];
    const instance = indexer(root, {
      progressEvery: 1,
      onProgress: (value) => progress.push({ ...value }),
    });
    const result = await instance.reindexAll();
    expect(result.phase).toBe('done');
    expect(result.total).toBe(3); // note.md、photo.png、outside.md
    expect(result.indexed).toBe(3);
    expect(progress.map((item) => item.phase)).toEqual(
      expect.arrayContaining(['scan', 'cleanup', 'index', 'done']),
    );
    const status = await instance.status();
    expect(status.files).toBe(3);
    expect(status.chunks).toBeGreaterThan(0);
    expect(status.journalMode).toBe('wal');
    expect(status.rebuilt).toBe(true);
    expect((await instance.search('BM25'))[0]?.path).toBe('note.md');
  });

  it('mtime+size 快路径跳过；内容 hash 相同只更新 mtime；内容变化重建块', async () => {
    const root = vault();
    const note = path.join(root, 'note.md');
    writeFileSync(note, '# 标题\n\n量子计算入门。\n');
    const instance = indexer(root);
    await instance.reindexAll();
    expect(await instance.updateFile('note.md')).toBe(false);

    const future = new Date(Date.now() + 5_000);
    utimesSync(note, future, future);
    expect(await instance.updateFile('note.md')).toBe(false);
    const storedMtime = Number(query(root, 'SELECT mtime FROM files')[0]?.mtime);
    expect(Math.abs(storedMtime - future.getTime())).toBeLessThan(5);

    writeFileSync(note, '# 标题\n\n知识图谱与检索评测。\n');
    expect(await instance.updateFile('note.md')).toBe(true);
    expect(await instance.search('量子计算')).toHaveLength(0);
    expect((await instance.search('知识图谱'))[0]?.path).toBe('note.md');
  });

  it('frontmatter 约定字段、双链、嵌入、Markdown 链接与标签都进索引表', async () => {
    const root = vault();
    writeFileSync(
      path.join(root, 'note.md'),
      [
        '---',
        'id: 01JD7',
        'title: 自定义标题',
        'tags: [ai, 读书]',
        'summary: 摘要',
        '---',
        '# 正文',
        '[[目标]] 与 ![[图片.png|300]] 还有 [说明](other.md) 和 [外链](https://example.com)。',
        '#正文标签 #父/子',
      ].join('\n'),
    );
    const instance = indexer(root);
    await instance.reindexAll();
    const rows = query(root, 'SELECT note_id, title, summary, frontmatter FROM files');
    expect(rows[0]?.note_id).toBe('01JD7');
    expect(rows[0]?.title).toBe('自定义标题');
    expect(rows[0]?.summary).toBe('摘要');
    expect(String(rows[0]?.frontmatter)).toContain('01JD7');
    expect((await instance.search('目标'))[0]?.title).toBe('自定义标题');
    const kinds = query(root, 'SELECT kind FROM links ORDER BY kind').map((row) => row.kind);
    expect(kinds).toContain('wiki');
    expect(kinds).toContain('embed');
    expect(kinds).toContain('md');
    expect(query(root, 'SELECT count(*) AS n FROM links').map((row) => row.n)[0]).toBe(3);
    const tags = query(root, 'SELECT tag FROM tags').map((row) => row.tag);
    expect(tags).toContain('ai');
    expect(tags).toContain('读书');
    expect(tags).toContain('正文标签');
  });

  it('applyChanges 处理 add / change / unlink / unlinkDir，addDir 忽略', async () => {
    const root = vault();
    mkdirSync(path.join(root, 'dir'), { recursive: true });
    writeFileSync(path.join(root, 'dir', 'a.md'), '量子计算');
    const instance = indexer(root);
    await instance.reindexAll();
    expect((await instance.status()).files).toBe(1);

    writeFileSync(path.join(root, 'dir', 'b.md'), '知识图谱');
    await instance.applyChanges([
      { type: 'addDir', relative: 'dir' },
      { type: 'add', relative: 'dir/b.md' },
    ]);
    expect((await instance.status()).files).toBe(2);

    writeFileSync(path.join(root, 'dir', 'a.md'), 'BM25 检索');
    await instance.applyChanges([{ type: 'change', relative: 'dir/a.md' }]);
    expect((await instance.search('BM25'))[0]?.path).toBe('dir/a.md');

    await instance.applyChanges([{ type: 'unlink', relative: 'dir/b.md' }]);
    expect((await instance.status()).files).toBe(1);
    await instance.applyChanges([{ type: 'unlinkDir', relative: 'dir' }]);
    expect((await instance.status()).files).toBe(0);
  });

  it('removeFile 清理索引；非法路径交给 onError 不抛出', async () => {
    const root = vault();
    writeFileSync(path.join(root, 'a.md'), '量子计算');
    const errors: unknown[] = [];
    const instance = indexer(root, { onError: (error) => errors.push(error) });
    await instance.reindexAll();
    expect(await instance.removeFile('a.md')).toBe(true);
    expect(await instance.removeFile('a.md')).toBe(false);
    expect(await instance.updateFile('../outside.md')).toBe(false);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('pause/resume 投递暂停进度并能继续完成；AbortSignal 可提前停止', async () => {
    const root = vault();
    writeFileSync(path.join(root, 'a.md'), '量子计算');
    const phases: string[] = [];
    const instance = indexer(root, {
      progressEvery: 1,
      onProgress: (value) => phases.push(value.phase),
    });
    instance.pause();
    const running = instance.reindexAll();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(phases).toContain('paused');
    instance.resume();
    expect((await running).phase).toBe('done');

    const controller = new AbortController();
    controller.abort();
    const aborted = await instance.reindexAll(controller.signal);
    expect(aborted.processed).toBe(0);
    expect(aborted.phase).toBe('done');
  });

  it('版本变化或库被删后，sync() 自动全量重建', async () => {
    const root = vault();
    writeFileSync(path.join(root, 'a.md'), '量子计算');
    const instance = indexer(root);
    await instance.reindexAll();
    const before = await instance.peekStatus();
    expect(before.reason).toBe('fresh');
    expect(before.files).toBe(1);

    const db = new DatabaseSync(indexDbPath(root));
    db.exec('PRAGMA user_version = 999');
    db.close();
    // 版本检查走 openIndexDatabase，只有重开连接才会触发。
    instance.close();
    const reopened = indexer(root);
    const after = await reopened.status();
    expect(after.reason).toBe('version');
    expect(after.rebuilt).toBe(true);
    expect(after.files).toBe(1);
    expect((await reopened.search('量子计算'))[0]?.path).toBe('a.md');

    rmSync(indexDbPath(root), { force: true });
    const rebuilt = await reopened.status();
    expect(rebuilt.rebuilt).toBe(true);
    expect(rebuilt.files).toBe(1);
  });
});
