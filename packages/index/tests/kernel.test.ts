import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  VaultIndexer,
  indexDbPath,
  openIndexDatabase,
  segment,
  segmentTerms,
  IndexStore,
} from '../src';

function tempVault(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-index-'));
  mkdirSync(path.join(root, '.zznote'), { recursive: true });
  return root;
}

describe('索引内核冒烟', () => {
  it('segment 使用 Intl.Segmenter 中文词典并过滤停用词', () => {
    expect(segment('研究生命的起源')).toBe('研究 生命 起源');
    expect(segment('用 React 写一个 Tiptap 编辑器')).toContain('react');
    expect(segmentTerms('链接 与 全文检索')).not.toContain('与');
  });

  it('WAL 库可建、可写、可查，删除旧块后 FTS 不再命中', () => {
    const root = tempVault();
    try {
      const opened = openIndexDatabase(root);
      expect(opened.rebuilt).toBe(true);
      const store = new IndexStore(opened.db);
      expect(store.status().journalMode).toBe('wal');
      store.replaceFile(
        {
          path: 'a.md',
          noteId: null,
          kind: 'md',
          title: 'a',
          mtime: 1,
          size: 10,
          hash: 'h1',
          frontmatter: null,
          summary: null,
        },
        [
          {
            ord: 0,
            headingPath: '',
            text: '量子计算',
            seg: segment('量子计算'),
            titleSeg: segment('a'),
            headingSeg: '',
            startLine: 1,
            endLine: 1,
            hasCode: false,
          },
        ],
        [],
        [],
      );
      expect(store.search('量子')).toHaveLength(1);
      expect(store.termDf('量子')).toBe(1);
      store.deleteFile('a.md');
      expect(store.search('量子')).toHaveLength(0);
      expect(store.termDf('量子')).toBe(0);
      store.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('增量索引能检索到新内容并自动重建被删的库', async () => {
    const root = tempVault();
    try {
      writeFileSync(
        path.join(root, 'note.md'),
        '# 标题\n\n智慧芽专利检索系统支持 BM25 与 FTS5。\n',
      );
      const indexer = new VaultIndexer({ vaultRoot: root });
      const progress = await indexer.reindexAll();
      expect(progress.phase).toBe('done');
      expect(progress.indexed).toBe(1);
      expect((await indexer.status()).files).toBe(1);
      expect((await indexer.search('BM25'))[0]?.path).toBe('note.md');

      writeFileSync(path.join(root, 'note.md'), '# 标题\n\n这段讲的是量子计算与知识图谱。\n');
      await indexer.updateFile('note.md');
      expect((await indexer.search('量子计算'))[0]?.path).toBe('note.md');
      expect(await indexer.search('BM25')).toHaveLength(0);

      rmSync(indexDbPath(root), { force: true });
      const rebuilt = await indexer.status();
      expect(rebuilt.rebuilt).toBe(true);
      expect(rebuilt.files).toBe(1);
      expect((await indexer.search('量子计算'))[0]?.path).toBe('note.md');
      indexer.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
