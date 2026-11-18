import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VaultIndexer, segmentTerms } from '@zznote/index';
import { afterEach, expect, it } from 'vitest';

import { DeepRetriever, type JudgeFn } from '../src';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
async function fixture(judge: JudgeFn) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-deep-progress-'));
  roots.push(root);
  writeFileSync(path.join(root, '缓存.md'), '# 缓存\n\n缓存配置使用容量参数。');
  writeFileSync(path.join(root, '缓存备忘.md'), '# 缓存备忘\n\n缓存配置还需要检查有效期。');
  const indexer = new VaultIndexer({ vaultRoot: root });
  await indexer.reindexAll();
  return new DeepRetriever(indexer, judge, { segment: segmentTerms, stopwords: new Set() });
}
it('判定尚未返回时已推送真实候选，最终选用与返回证据一致', async () => {
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const started = new Promise<void>((resolve) => (entered = resolve));
  const retriever = await fixture(async (input) => {
    entered();
    await gate;
    return {
      items: input.candidates.map((c) => ({ id: c.id, score: 0.9, role: 'answer' })),
      sufficient: true,
      missing: '',
      inputTokens: 0,
    };
  });
  const events: { phase: string; hop: number; paths: string[] }[] = [];
  const pending = retriever.retrieve('缓存配置', {
    budget: { finalTop: 1 },
    onProgress: (event) => events.push(event),
  });
  await started;
  expect(events[0]).toMatchObject({ phase: 'candidate', hop: 0 });
  expect(events[0]?.paths.sort()).toEqual(['缓存.md', '缓存备忘.md'].sort());
  release();
  const result = await pending;
  expect(events.at(-1)).toEqual({
    phase: 'selected',
    hop: 0,
    paths: result.evidence.map((e) => e.path),
  });
});

it('已取消的请求不发出新的文件进度', async () => {
  const retriever = await fixture(async () => {
    throw new Error('should not judge');
  });
  const controller = new AbortController();
  controller.abort();
  const events: unknown[] = [];
  await expect(
    retriever.retrieve('缓存', {
      signal: controller.signal,
      onProgress: (event) => events.push(event),
    }),
  ).rejects.toThrow();
  expect(events).toEqual([]);
});

it('图谱扩展裁剪候选时，最终证据仍全部计入实际候选轨迹', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-graph-progress-'));
  roots.push(root);
  mkdirSync(path.join(root, '甲'));
  mkdirSync(path.join(root, '乙'));
  writeFileSync(path.join(root, '起点.md'), '# 起点\n\n起点是任务入口。');
  writeFileSync(path.join(root, '甲/同名.md'), '# 同名\n\n[[起点]] 的联动处理。');
  writeFileSync(path.join(root, '乙/同名.md'), '# 同名\n\n同名条目的额外说明。');
  const indexer = new VaultIndexer({ vaultRoot: root });
  await indexer.reindexAll();
  const retriever = new DeepRetriever(
    indexer,
    async (input) => ({
      items: input.candidates.map((c) => ({ id: c.id, score: 0.9, role: 'bridge' })),
      sufficient: false,
      missing: '',
      inputTokens: 0,
    }),
    { segment: segmentTerms, stopwords: new Set() },
  );
  const events: { phase: string; paths: string[] }[] = [];
  const result = await retriever.retrieve('起点', {
    budget: { hop0Candidates: 1, expandTerms: 0, maxCandidatesPerHop: 1, maxHops: 1 },
    ablations: { finalRescore: false },
    onProgress: (event) => events.push(event),
  });
  expect(result.evidence.map((e) => e.path)).toContain('甲/同名.md');
  expect(result.evidence.map((e) => e.path)).toContain('乙/同名.md');
  const candidates = new Set(events.filter((e) => e.phase === 'candidate').flatMap((e) => e.paths));
  for (const item of result.evidence) expect(candidates.has(item.path), item.path).toBe(true);
});
