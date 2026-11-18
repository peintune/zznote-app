import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
