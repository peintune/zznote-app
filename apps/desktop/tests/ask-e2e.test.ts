/**
 * 问答链路的**真实索引**验证（AI-05）。
 *
 * 放在 `apps/desktop/tests` 而不是 `packages/ai/tests`：这一步要同时引
 * `@zznote/index` 与 `@zznote/retrieval`，而依赖方向规则把 `packages/ai` 限定为
 * 「只依赖 shared」（连测试也不放过）。app 层可以依赖所有包，是这类**跨包集成**
 * 的正确位置。
 *
 * 这一层能发现假数据测不出的问题：路径格式不一致（`a.md` vs `./a.md`）、
 * 证据为空但检索其实有结果、编号错位等。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VaultIndexer, segmentTerms } from '@zznote/index';
import { DeepRetriever } from '@zznote/retrieval';
import { afterEach, describe, expect, it } from 'vitest';

import { NO_EVIDENCE, askNotes, segmentAnswer, type AskRetrieval } from '@zznote/ai';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function makeVault(notes: Record<string, string>): Promise<VaultIndexer> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-ask-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(notes)) {
    const file = path.join(root, relPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  const indexer = new VaultIndexer({ vaultRoot: root });
  await indexer.reindexAll();
  return indexer;
}

/** 把 DeepRetriever 适配成 AskRetriever（结构类型，不需要显式依赖）。 */
function asAskRetriever(deep: DeepRetriever): { retrieve: (q: string) => Promise<AskRetrieval> } {
  return {
    retrieve: async (question: string) => {
      const result = await deep.retrieve(question);
      return {
        evidence: result.evidence.map((item) => ({
          path: item.path,
          title: item.title,
          text: item.text,
          score: item.score,
        })),
        trace: { degraded: result.trace.degraded, hops: result.trace.hops },
      };
    },
  };
}

describe('真实索引 + 检索', () => {
  it('检索到证据、回答带引用、引用路径能对上文件', async () => {
    const indexer = await makeVault({
      '缓存策略.md': '# 缓存策略\n\n缓存策略决定命中率，策略要考虑容量与淘汰。',
      '索引设计.md': '# 索引设计\n\n索引分片与倒排结构的关系。',
    });

    const deep = new DeepRetriever(
      indexer,
      async (input) => ({
        items: input.candidates.map((candidate) => ({
          id: candidate.id,
          score: 0.9,
          role: 'answer' as const,
        })),
        sufficient: true,
        missing: '',
      }),
      { segment: segmentTerms, stopwords: new Set<string>() },
    );

    let promptText = '';
    const result = await askNotes('缓存策略怎么设计？', {
      retriever: asAskRetriever(deep),
      generate: async (messages) => {
        promptText = messages.map((message) => message.content).join('\n');
        return '缓存策略决定命中率[1]。';
      },
    });

    expect(result.noEvidence).toBe(false);
    expect(result.sources.length).toBeGreaterThan(0);
    // 真实路径必须出现在 Prompt 里。
    expect(promptText).toContain('缓存策略.md');
    // 引用编号与 sources 一一对应。
    expect(result.sources[0]!.index).toBe(1);

    // 引用能渲染成可点击片段。
    const segments = segmentAnswer(result.answer, result.sources);
    expect(segments.some((segment) => segment.type === 'citation')).toBe(true);
  });

  it('库里没有相关内容时不调模型', async () => {
    const indexer = await makeVault({ '无关.md': '# 天气\n\n今天晴。' });
    const deep = new DeepRetriever(
      indexer,
      async () => ({ items: [], sufficient: true, missing: '' }),
      { segment: segmentTerms, stopwords: new Set<string>() },
    );

    let called = false;
    const result = await askNotes('量子纠缠的退相干时间是多少？', {
      retriever: asAskRetriever(deep),
      generate: async () => {
        called = true;
        return '编的答案';
      },
    });

    expect(called).toBe(false);
    expect(result.answer).toBe(NO_EVIDENCE);
  });

  it('trace 透出真实的跳数与候选数', async () => {
    const indexer = await makeVault({
      'a.md': '# 甲\n\n缓存策略与索引分片关系密切。',
      'b.md': '# 乙\n\n索引分片切开数据。',
    });
    const deep = new DeepRetriever(
      indexer,
      async (input) => ({
        items: input.candidates.map((candidate) => ({
          id: candidate.id,
          score: candidate.path === 'a.md' ? 0.8 : 0.6,
          role: (candidate.path === 'a.md' ? 'bridge' : 'answer') as 'bridge' | 'answer',
        })),
        sufficient: false,
        missing: '',
      }),
      { segment: segmentTerms, stopwords: new Set<string>() },
    );

    const result = await askNotes('缓存策略', {
      retriever: asAskRetriever(deep),
      generate: async () => '答案[1]。',
    });
    expect(result.trace.hops.length).toBeGreaterThan(0);
    expect(result.trace.hops[0]!.candidates).toBeGreaterThan(0);
  });
});
