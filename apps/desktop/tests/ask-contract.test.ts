/**
 * 检索轨迹过 `ai.ask` 的严格出参契约（AI-10 抓到、AI-11 调整）。
 *
 * 从 `ai-judge.test.ts` 拆出来：那份测试管判定器，这条管 IPC 契约，关注点不同，
 * 而且合在一起会顶破 400 行上限。
 *
 * 真实 trace 带内部审计字段（`graphNeighbors`/`judgeCalls`/`missing`），而契约是 `.strict()` 的，
 * 直接透传会让 answer 档每次提问都返回 `IPC output is invalid`。
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VaultIndexer, segmentTerms } from '@zznote/index';
import { DeepRetriever } from '@zznote/retrieval';
import { IpcContracts } from '@zznote/shared';
import { describe, expect, it } from 'vitest';

import { contractTrace } from '../src/main/ask-service';
import { createAiJudge } from '../src/main/retrieval/ai-judge';

const GOOD = JSON.stringify({
  items: [
    { id: 1, score: 0.9, role: 'answer' },
    { id: 2, score: 0.05, role: 'irrelevant' },
  ],
  sufficient: true,
  missing: '',
});

describe('检索轨迹过 IPC 契约', () => {
  it('DeepRetriever 的真实 trace 收窄后能通过 ai.ask 的严格出参校验', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-trace-'));
    try {
      writeFileSync(path.join(root, 'a.md'), '# 缓存\n\n缓存策略决定命中率。');
      writeFileSync(path.join(root, 'b.md'), '# 索引\n\n索引分片与倒排结构。');
      const indexer = new VaultIndexer({ vaultRoot: root });
      await indexer.reindexAll();

      const generate = async (): Promise<string> => GOOD;
      const deep = new DeepRetriever(indexer, createAiJudge({ generate }), {
        segment: segmentTerms,
        stopwords: new Set<string>(),
      });
      const { trace } = await deep.retrieve('缓存策略');

      // `timings` 是 AI-11 起的必填字段，两半都给合法值，保证失败原因**只能**是 trace。
      const timings = {
        totalMs: 0,
        retrieveMs: 0,
        judgeCalls: 0,
        judgeMs: 0,
        generateMs: null,
        firstTokenMs: null,
      };

      // 真实 trace 带内部审计字段，契约是 `.strict()` 的：直接透传必然失败。
      expect(trace.hops[0]).toHaveProperty('judgeCalls');
      const raw = IpcContracts['ai.ask'].output.safeParse({
        mode: 'answer',
        answer: '',
        sources: [],
        trace,
        degraded: false,
        timings,
        conversationId: null,
        messageId: null,
        rewritten: null,
      });
      expect(raw.success).toBe(false);
      // 失败路径要指向 trace，而不是别的字段。
      expect(raw.error?.issues.some((issue) => issue.path[0] === 'trace')).toBe(true);
      expect(raw.error?.issues.every((issue) => issue.path[0] === 'trace')).toBe(true);

      const narrowed = IpcContracts['ai.ask'].output.safeParse({
        mode: 'answer',
        answer: '',
        sources: [],
        trace: contractTrace(trace),
        degraded: false,
        timings,
        conversationId: null,
        messageId: null,
        rewritten: null,
      });
      expect(narrowed.success).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
