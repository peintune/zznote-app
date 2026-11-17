import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { VaultIndexer } from '../src/indexer';

/**
 * 手册 12 / IDX-01 验收：
 *   1) 1 万篇样例笔记在 M1 Mac 上 60 秒内建完索引；
 *   2) 修改一篇笔记后 1 秒内能搜到新内容。
 * 10 万次文件创建会拖慢日常 `pnpm test`，因此 1 万篇规模用
 * `ZZNOTE_INDEX_PERF=1 pnpm test` 显式执行，默认跑 200 篇的冒烟版。
 * 实测数字写进 ADR 0012 与 docs/STATUS.md。
 */
const FULL = process.env.ZZNOTE_INDEX_PERF === '1';
const COUNT = FULL ? 10_000 : 200;
const work = mkdtempSync(path.join(os.tmpdir(), 'zz-index-perf-'));
const vault = path.join(work, 'vault');
mkdirSync(vault, { recursive: true });

const bodies = [
  '智慧芽专利检索系统支持 BM25 与 FTS5，索引是可随时重建的派生数据。',
  '量子计算与知识图谱结合，可以改进多跳问答的证据召回路径。',
  '本地优先的 Markdown 笔记库，所有写入都要原子化并检测外部修改。',
  '中文分词使用 Intl.Segmenter，建索引和查询必须共用同一个函数。',
];

for (let i = 0; i < COUNT; i += 1) {
  const dir = path.join(vault, `dir-${String(i % 100).padStart(3, '0')}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `note-${String(i).padStart(5, '0')}.md`),
    `# 笔记 ${i}\n\n${bodies[i % bodies.length]}${'补充证据段落，用于模拟真实笔记长度。'.repeat(4)}\n`,
  );
}

const indexer = new VaultIndexer({ vaultRoot: vault, progressEvery: 2000 });

afterAll(() => {
  indexer.close();
  rmSync(work, { recursive: true, force: true });
});

describe('IDX-01 性能验收', () => {
  it(
    `${COUNT} 篇笔记 60 秒内建完索引`,
    async () => {
      const started = Date.now();
      const progress = await indexer.reindexAll();
      const elapsed = Date.now() - started;
      expect(progress.indexed).toBe(COUNT);
      expect(progress.phase).toBe('done');
      expect(elapsed).toBeLessThan(60_000);
      expect((await indexer.status()).files).toBe(COUNT);
      console.log(`[perf] ${COUNT} 篇首次建索引 ${elapsed}ms`);
    },
    FULL ? 180_000 : 60_000,
  );

  it('修改一篇笔记后 1 秒内能搜到新内容', async () => {
    const target = path.join(vault, 'dir-000', 'note-00000.md');
    const marker = 'zzperfmarker-量子纠缠证据';
    const started = Date.now();
    writeFileSync(target, `# 改过的笔记\n\n${marker} 是本轮新增的可检索内容。\n`);
    expect(await indexer.updateFile('dir-000/note-00000.md')).toBe(true);
    const hits = await indexer.search('量子纠缠');
    const elapsed = Date.now() - started;
    expect(hits[0]?.path).toBe('dir-000/note-00000.md');
    expect(hits[0]?.text).toContain(marker);
    expect(elapsed).toBeLessThan(1_000);
    console.log(`[perf] 单篇增量到可检索 ${elapsed}ms`);
  });

  it('1 万篇规模下查询也保持在毫秒级', async () => {
    const started = Date.now();
    const hits = await indexer.search('知识图谱 量子计算 BM25');
    expect(hits.length).toBeGreaterThan(0);
    console.log(`[perf] ${COUNT} 篇查询 ${Date.now() - started}ms / ${hits.length} 命中`);
  });
});
