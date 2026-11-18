/**
 * JEV 判定适配器（AI-14）。
 *
 * 用注入的打分函数代替真实接口，断言**接线契约**：候选怎么分批、分数怎么映射、
 * 失败时是否整批抛错、熔断是否生效。JEV 判得准不准不在这里测。
 *
 * 最后一组用真实索引与 `DeepRetriever`：验证没有 `bridge` 信号时多跳仍能走到第 2 跳，
 * 以及入选门槛 0.5 真的生效。这两条单独测每一层都测不出。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SYSTEMONE_MAX_CANDIDATES, SystemOneError, type SystemOneOptions } from '@zznote/ai';
import { VaultIndexer, segmentTerms } from '@zznote/index';
import { DeepRetriever, type Evidence, type JudgeInput } from '@zznote/retrieval';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SYSTEMONE_THRESHOLD,
  createSystemOneJudge,
  type ScoreFn,
  type SystemOneTarget,
} from '../src/main/retrieval/systemone-judge';

const target: SystemOneTarget = {
  endpoint: 'https://gw.example.com/v1/systemone',
  model: 'jev-1.14',
  key: 'k',
  timeout: 30,
};

function evidence(id: string, text: string): Evidence {
  return {
    id,
    path: `${id}.md`,
    title: id,
    chunkId: Number(id.replace(/\D/g, '')) || 0,
    headingPath: '',
    text,
    bm25: -1,
    score: null,
    role: null,
    hop: 0,
    firstRank: 0,
  };
}

function input(candidates: Evidence[], overrides: Partial<JudgeInput> = {}): JudgeInput {
  return { question: '握手为什么超时', context: [], candidates, missing: '', ...overrides };
}

/** 记录每次调用，并按文本里的关键字返回分数（含「高」→0.9，含「中」→0.5，其余 0.1）。 */
function keywordScorer(): { score: ScoreFn; calls: SystemOneOptions[] } {
  const calls: SystemOneOptions[] = [];
  const score: ScoreFn = async (options) => {
    calls.push(options);
    return options.candidates.map((text) =>
      text.includes('高') ? 0.9 : text.includes('中') ? 0.5 : 0.1,
    );
  };
  return { score, calls };
}

describe('分数与角色的映射', () => {
  it('分数原样进入 items，门槛 0.5：≥0.5 是 answer，其余 irrelevant（恰好 0.5 算入选）', async () => {
    const { score } = keywordScorer();
    const judge = createSystemOneJudge({ target, score });
    const out = await judge(
      input([evidence('c1', '高'), evidence('c2', '中'), evidence('c3', '低')]),
    );
    expect(out.items).toEqual([
      { id: 'c1', score: 0.9, role: 'answer' },
      { id: 'c2', score: 0.5, role: 'answer' },
      { id: 'c3', score: 0.1, role: 'irrelevant' },
    ]);
    expect(SYSTEMONE_THRESHOLD).toBe(0.5);
  });

  it('不编造 bridge / sufficient / missing', async () => {
    const { score } = keywordScorer();
    const out = await createSystemOneJudge({ target, score })(input([evidence('c1', '高')]));
    expect(out.items.every((item) => item.role !== 'bridge')).toBe(true);
    expect(out.sufficient).toBe(false);
    expect(out.missing).toBe('');
  });

  it('把问题与候选原文、连接信息原样交给打分函数', async () => {
    const { score, calls } = keywordScorer();
    await createSystemOneJudge({ target, score })(
      input([evidence('c1', '甲'), evidence('c2', '乙')], { question: '问题X' }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      endpoint: target.endpoint,
      model: 'jev-1.14',
      key: 'k',
      timeout: 30,
      query: '问题X',
      candidates: ['甲', '乙'],
    });
  });
});

describe('分批', () => {
  it('24 条候选切成两批（12 + 12），分数按原顺序拼回', async () => {
    const calls: SystemOneOptions[] = [];
    const score: ScoreFn = async (options) => {
      calls.push(options);
      // 分数 = 候选文本里的序号 / 100：能检验拼回顺序是否正确。
      return options.candidates.map((text) => Number(text) / 100);
    };
    const candidates = Array.from({ length: 24 }, (_, index) =>
      evidence(`c${index}`, String(index)),
    );
    const out = await createSystemOneJudge({ target, score })(input(candidates));

    expect(calls.map((call) => call.candidates.length)).toEqual([12, 12]);
    expect(calls.every((call) => call.candidates.length <= SYSTEMONE_MAX_CANDIDATES)).toBe(true);
    expect(out.items.map((item) => item.id)).toEqual(candidates.map((item) => item.id));
    expect(out.items.map((item) => item.score)).toEqual(candidates.map((_, index) => index / 100));
  });

  it('两批是并行发出的（第二批不等第一批返回）', async () => {
    let inFlight = 0;
    let peak = 0;
    const score: ScoreFn = async (options) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return options.candidates.map(() => 0.5);
    };
    const candidates = Array.from({ length: 13 }, (_, index) => evidence(`c${index}`, 'x'));
    await createSystemOneJudge({ target, score })(input(candidates));
    expect(peak).toBe(2);
  });

  it('没有候选：不发请求', async () => {
    const { score, calls } = keywordScorer();
    const out = await createSystemOneJudge({ target, score })(input([]));
    expect(out.items).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('失败与熔断', () => {
  it('任何一批失败，整次判定抛错，不返回部分分数', async () => {
    let call = 0;
    const score: ScoreFn = async (options) => {
      call += 1;
      if (call === 2) throw new SystemOneError('判定服务返回了错误（错误码 500）。');
      return options.candidates.map(() => 0.9);
    };
    const candidates = Array.from({ length: 13 }, (_, index) => evidence(`c${index}`, 'x'));
    await expect(createSystemOneJudge({ target, score })(input(candidates))).rejects.toThrow(
      '错误码 500',
    );
  });

  it('打分函数返回的数量不对：当作失败，不拿错位的分数用', async () => {
    const score: ScoreFn = async () => [0.9];
    await expect(
      createSystemOneJudge({ target, score })(input([evidence('c1', 'a'), evidence('c2', 'b')])),
    ).rejects.toThrow('数量');
  });

  it('第一次失败后熔断：同一个判定器的后续调用直接抛同一个错误，不再发请求', async () => {
    let calls = 0;
    const score: ScoreFn = async () => {
      calls += 1;
      throw new SystemOneError('无法连接判定服务，请检查地址与网络。');
    };
    const judge = createSystemOneJudge({ target, score });
    const first = await judge(input([evidence('c1', 'a')])).catch((caught: unknown) => caught);
    const second = await judge(input([evidence('c2', 'b')])).catch((caught: unknown) => caught);
    expect(calls).toBe(1);
    expect(second).toBe(first);
  });

  it('熔断挂在实例上：新建一个判定器就恢复（一次提问一个实例）', async () => {
    let healthy = false;
    const score: ScoreFn = async (options) => {
      if (!healthy) throw new SystemOneError('down');
      return options.candidates.map(() => 0.9);
    };
    await expect(
      createSystemOneJudge({ target, score })(input([evidence('c1', 'a')])),
    ).rejects.toThrow('down');
    healthy = true;
    const out = await createSystemOneJudge({ target, score })(input([evidence('c1', 'a')]));
    expect(out.items).toHaveLength(1);
  });

  it('取消信号传到打分函数：输入自带的优先，否则用注入的', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const score: ScoreFn = async (options) => {
      seen.push(options.signal);
      return options.candidates.map(() => 0.5);
    };
    const injected = new AbortController();
    const own = new AbortController();
    await createSystemOneJudge({ target, score, signal: injected.signal })(
      input([evidence('c1', 'a')], { signal: own.signal }),
    );
    await createSystemOneJudge({ target, score, signal: injected.signal })(
      input([evidence('c1', 'a')]),
    );
    expect(seen[0]).toBe(own.signal);
    expect(seen[1]).toBe(injected.signal);
  });
});

describe('与 DeepRetriever 接线（真实索引）', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function makeVault(notes: Record<string, string>): Promise<VaultIndexer> {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-s1-'));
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

  const segmenter = { segment: segmentTerms, stopwords: new Set<string>() };

  it('没有 bridge 信号时第 2 跳仍然发生（种子按分数取），且 sufficient 恒假不会提前停', async () => {
    const indexer = await makeVault({
      '协议.md': '# 握手\n\n霜见协议的握手依赖冰线装置控制超时。\n',
      '冰线.md': '# 冰线\n\n冰线装置默认三十秒后触发寒潮重置。\n',
      '无关一.md': '# 做饭\n\n今天煮了一锅汤。\n',
      '无关二.md': '# 天气\n\n明天有雨。\n',
      '无关三.md': '# 运动\n\n每周跑步三次。\n',
    });
    // 只有含「握手」的段落高分；之后含「冰线」的段落也高分。
    const score: ScoreFn = async (options) =>
      options.candidates.map((text) =>
        text.includes('握手') || text.includes('冰线') ? 0.9 : 0.05,
      );
    const seenContexts: number[] = [];
    const judge = createSystemOneJudge({ target, score });
    const wrapped = async (judgeInput: JudgeInput) => {
      seenContexts.push(judgeInput.context.length);
      return judge(judgeInput);
    };

    const result = await new DeepRetriever(indexer, wrapped, segmenter).retrieve('握手为什么超时', {
      budget: { threshold: SYSTEMONE_THRESHOLD, maxJudge: 4 },
    });

    expect(result.trace.degraded).toBe(false);
    // 第 0 跳之后还有第 1 跳：judge 至少被调用两次，且第二次已带着第 1 跳选中的上下文。
    expect(result.trace.hops.length).toBeGreaterThanOrEqual(2);
    expect(seenContexts.some((count) => count > 0)).toBe(true);
    // 两篇相关笔记都在结果里。不断言谁排第一：两者同分（0.9），平局由 BM25 决定，
    // 那是检索层的细节，不是这个适配器的契约。
    const paths = result.evidence.map((item) => item.path);
    expect(paths).toContain('协议.md');
    expect(paths).toContain('冰线.md');
  });

  it('门槛 0.5 真的生效：0.4 的段落不进 context，0.5 的进', async () => {
    const indexer = await makeVault({
      'a.md': '# 策略\n\n缓存策略很重要。\n',
      'b.md': '# 策略\n\n缓存策略不太重要。\n',
    });
    const score: ScoreFn = async (options) =>
      options.candidates.map((text) => (text.includes('很重要') ? 0.5 : 0.4));
    const judge = createSystemOneJudge({ target, score });

    const result = await new DeepRetriever(indexer, judge, segmenter).retrieve('缓存策略', {
      budget: { threshold: SYSTEMONE_THRESHOLD, maxHops: 0 },
      ablations: { graphExpansion: false, finalRescore: false },
    });
    // 第 0 跳只有 0.5 的那一段入选。
    expect(result.trace.hops[0]?.added).toBe(1);
  });

  it('判定服务不可用：检索降级并标记 degraded，而不是抛给用户', async () => {
    const indexer = await makeVault({ 'a.md': '# 策略\n\n缓存策略。\n' });
    const score: ScoreFn = async () => {
      throw new SystemOneError('无法连接判定服务，请检查地址与网络。');
    };
    const result = await new DeepRetriever(
      indexer,
      createSystemOneJudge({ target, score }),
      segmenter,
    ).retrieve('缓存策略');
    expect(result.trace.degraded).toBe(true);
    expect(result.evidence.length).toBeGreaterThan(0);
  });
});
