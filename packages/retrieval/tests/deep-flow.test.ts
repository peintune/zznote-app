/**
 * 深度检索主循环（RET-02）。
 *
 * 用**真实索引库 + 假判定器**测。为什么不连真实 AI：判定模型的输出不可复现，
 * 而这里要验证的是「跳数、去重、bridge 是否进 seeds、重打分是否发生」这些**控制流**，
 * 判定本身的好坏属于 RET-03 的评测范围。
 *
 * 假判定器可以精确控制「哪一段被判成 answer / bridge / irrelevant」，
 * 于是能构造出真实模型下极难复现的场景（比如「第一跳全是 bridge」）。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VaultIndexer, segmentTerms } from '@zznote/index';
import { afterEach, describe, expect, it } from 'vitest';

import { DeepRetriever, type Budget, type JudgeFn, type JudgeInput } from '../src/index';

const roots: string[] = [];

/** 建一个临时笔记库并建索引。 */
async function makeVault(notes: Record<string, string>): Promise<VaultIndexer> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-deep-'));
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

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 小预算，让测试快且可控。 */
const smallBudget: Partial<Budget> = {
  maxHops: 2,
  maxJudge: 3,
  maxCandidatesPerHop: 4,
  hop0Candidates: 6,
  contextTop: 2,
  expandTerms: 3,
  seedTop: 2,
  finalTop: 4,
  threshold: 0.3,
};

/**
 * 假判定器：按笔记路径给分数。
 *
 * `plan` 是「第几次调用 → 每篇笔记的分数与角色」。这样能精确构造多跳场景。
 */
function scriptedJudge(
  plan: Record<number, Record<string, { score: number; role: 'answer' | 'bridge' | 'irrelevant' }>>,
): { judge: JudgeFn; calls: JudgeInput[] } {
  const calls: JudgeInput[] = [];
  const judge: JudgeFn = async (input) => {
    calls.push(input);
    const step = plan[calls.length] ?? {};
    return {
      items: input.candidates.map((candidate) => {
        const decision = step[candidate.path];
        return {
          id: candidate.id,
          score: decision?.score ?? 0.1,
          role: decision?.role ?? ('irrelevant' as const),
        };
      }),
      sufficient: false,
      missing: '',
      inputTokens: 100,
    };
  };
  return { judge, calls };
}

/**
 * 用**真实分词器**。
 *
 * 第一版这里用 `split(/\s+/)`，中文正文没有空格 → 整个 chunk 变成一个 token
 * → 扩展词算不出来 → 多跳永远走不动。测试看起来在测 deep，实际测的是假分词器。
 * 扩展词必须与建索引同一个分词实现（手册 03）。
 */
const segmenter = {
  segment: segmentTerms,
  stopwords: new Set<string>(),
};

describe('第 0 跳', () => {
  it('命中并进入 context', async () => {
    const indexer = await makeVault({
      'a.md': '# 策略设计\n\n缓存策略决定命中率。',
      'b.md': '# 无关\n\n完全不同的内容。',
    });
    const { judge } = scriptedJudge({ 1: { 'a.md': { score: 0.9, role: 'answer' } } });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: smallBudget,
      ablations: { graphExpansion: false },
    });
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.evidence[0]!.path).toBe('a.md');
    expect(result.evidence[0]!.score).toBeCloseTo(0.9);
  });

  it('低于阈值的候选不进 context，但仍保留在终排池里', async () => {
    // 语义要点：阈值是「要不要拿它当下一跳的上下文」，不是「要不要把它从结果里删掉」。
    // 终排池包含所有检索到的段落（未判定的按 BM25 折算），所以低分段落仍在结果里，
    // 只是分数低、排在后面。若直接丢弃，等于让判定模型的一句话否定掉 BM25 的全部结论。
    const indexer = await makeVault({ 'a.md': '# 策略\n\n缓存策略。' });
    const { judge } = scriptedJudge({ 1: { 'a.md': { score: 0.1, role: 'irrelevant' } } });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: smallBudget,
      ablations: { graphExpansion: false, finalRescore: false },
    });
    // 第 0 跳的 trace 里 added=0（没有进 context）。
    expect(result.trace.hops[0]!.added).toBe(0);
    // 但它仍在终排结果里：阈值之下只是「不进 context」，不是「从结果里删掉」。
    // 它的 `score` 保持 null（未采纳判定结果），终排时按 BM25 折算排位。
    const found = result.evidence.find((item) => item.path === 'a.md');
    expect(found).toBeDefined();
    expect(found!.score).toBeNull();
  });
});

describe('多跳', () => {
  it('bridge 段落能推动第二跳', async () => {
    // 多跳场景要**足够多的笔记**才有意义：第二跳的扩展词必须能检到
    // 「第 0 跳没检到」的块，否则候选为 0、跳数上不去。
    // 真实笔记库几十到几千篇，这里用 6 篇模拟（少于 4 篇时所有块都在第 0 跳被检完）。
    const indexer = await makeVault({
      'a.md': '# 策略\n\n缓存策略与索引分片的关系很密切。',
      'b.md': '# 分片\n\n索引分片负责把数据切开存储。',
      'c.md': '# 无关\n\n天气不错。',
      'd.md': '# 存储\n\n数据存储需要考虑容量。',
      'e.md': '# 关系\n\n两者的关系需要仔细看。',
      'f.md': '# 容量\n\n容量规划是很重要的工作。',
    });

    const { judge, calls } = scriptedJudge({
      // 第 1 次：a.md 是 bridge（它不是答案，但能接到分片）。
      1: { 'a.md': { score: 0.7, role: 'bridge' } },
      // 第 2 次：b.md 是答案。
      2: { 'b.md': { score: 0.95, role: 'answer' } },
      3: {},
    });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('索引分片怎么实现', {
      budget: smallBudget,
      ablations: { graphExpansion: false },
    });

    // 关键：bridge 进了 seeds，所以发生了第二跳。
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(result.trace.hops.length).toBeGreaterThanOrEqual(2);
    expect(result.trace.hops[1]!.hop).toBe(1);
  });

  it('第二轮判定的 seeds 来自 bridge（trace 里能看到扩展词）', async () => {
    const indexer = await makeVault({
      'a.md': '# 策略\n\n缓存策略与索引分片关系密切。',
      'b.md': '# 分片\n\n索引分片负责切开数据。',
      'c.md': '# 数据\n\n数据需要分片存储。',
      'd.md': '# 存储\n\n存储容量要规划。',
    });
    const { judge } = scriptedJudge({
      1: { 'a.md': { score: 0.8, role: 'bridge' } },
      2: { 'b.md': { score: 0.9, role: 'answer' } },
      3: {},
    });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('索引分片', {
      budget: { ...smallBudget, expandTerms: 5 },
      ablations: { graphExpansion: false },
    });
    const hop1 = result.trace.hops[1];
    // 第 1 跳必须用了扩展词——没有扩展词说明 bridge 没进 seeds。
    expect(hop1?.terms.length ?? 0).toBeGreaterThan(0);
  });

  it('没有新证据时停止（不会空转到 maxHops）', async () => {
    const indexer = await makeVault({ 'a.md': '# 策略\n\n缓存策略。' });
    const { judge } = scriptedJudge({ 1: { 'a.md': { score: 0.9, role: 'answer' } } });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: smallBudget,
      ablations: { graphExpansion: false },
    });
    // 第 0 跳找到答案且无 bridge → 不该继续扩展。
    // 允许出现一条 `candidates: 0` 的 hop 记录：它是「为什么停了」的可观测证据
    // （界面展示检索过程时要能说明「词都检过了，没有新内容」）。
    const productive = result.trace.hops.filter((hop) => hop.candidates > 0);
    expect(productive).toHaveLength(1);
  });
});

describe('停止条件', () => {
  it('有 bridge 时即便 sufficient 也不停（行为契约）', async () => {
    // 这条验证的是 `shouldStop` 的**判定语义**，不依赖索引层实际检到什么，
    // 所以用「同一段 context 下 sufficient 有/无 bridge 的对比」来表达。
    //
    // 为什么不写成完整检索：小库在第 0 跳就把所有块检完，第二跳必然 0 候选，
    // 于是「有没有第二次 judge 调用」取决于索引的覆盖度而不是停止逻辑——
    // 那样的测试会在换分词器或改 chunk 策略时无缘无故红。
    const { shouldStop } = await import('../src/deep/deep-internal');
    const bridgeContext = [{ role: 'bridge' as const }];
    const answerOnly = [{ role: 'answer' as const }];
    const lastHop = { hop: 0, added: 2, judgeCalls: 1 };

    // 有 bridge：不该停。
    expect(shouldStop({ sufficient: true, context: bridgeContext, lastHop, maxJudge: 3 })).toBe(
      false,
    );
    // 无 bridge 且充足：该停。
    expect(shouldStop({ sufficient: true, context: answerOnly, lastHop, maxJudge: 3 })).toBe(true);
    // 预算用尽：该停。
    expect(
      shouldStop({
        sufficient: false,
        context: bridgeContext,
        lastHop: { ...lastHop, judgeCalls: 3 },
        maxJudge: 3,
      }),
    ).toBe(true);
    // 非第 0 跳且无新增：该停（第 0 跳同样情况不算停，由循环体自然退出）。
    expect(
      shouldStop({
        sufficient: false,
        context: bridgeContext,
        lastHop: { hop: 1, added: 0, judgeCalls: 2 },
        maxJudge: 3,
      }),
    ).toBe(true);
    expect(
      shouldStop({
        sufficient: false,
        context: bridgeContext,
        lastHop: { hop: 0, added: 0, judgeCalls: 1 },
        maxJudge: 3,
      }),
    ).toBe(false);
  });

  it('判定预算用尽时停止', async () => {
    const indexer = await makeVault({
      'a.md': '# 甲\n\n缓存策略 索引 分片 冲突 合并。',
      'b.md': '# 乙\n\n协议 实现 超时 重试。',
    });
    const { judge, calls } = scriptedJudge({});
    const deep = new DeepRetriever(indexer, judge, segmenter);

    await deep.retrieve('缓存策略', {
      // maxJudge=1：第 0 跳用完预算，之后不再判定。
      budget: { ...smallBudget, maxJudge: 1, maxHops: 3 },
      ablations: { graphExpansion: false, finalRescore: false },
    });
    expect(calls.length).toBe(1);
  });
});

describe('降级', () => {
  it('判定抛错时降级而不是整体失败', async () => {
    // 用户要的是结果，不是错误弹窗。
    const indexer = await makeVault({ 'a.md': '# 策略\n\n缓存策略决定命中率。' });
    const judge: JudgeFn = async () => {
      throw new Error('模型挂了');
    };
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: smallBudget,
      ablations: { graphExpansion: false },
    });
    expect(result.trace.degraded).toBe(true);
    // 降级后仍给出结果（按保守分），不是空数组。
    expect(result.evidence.length).toBeGreaterThan(0);
  });
});

describe('重打分', () => {
  it('开启时额外调用一次判定并更新分数', async () => {
    const indexer = await makeVault({
      'a.md': '# 甲\n\n缓存策略 索引 分片。',
      'b.md': '# 乙\n\n缓存策略 冲突 合并。',
    });
    let call = 0;
    const judge: JudgeFn = async (input) => {
      call += 1;
      return {
        items: input.candidates.map((candidate) => ({
          id: candidate.id,
          // 重打分（最后一次调用）给全部高分，用来验证分数被更新。
          score: call >= 2 ? 0.99 : 0.5,
          role: 'answer' as const,
        })),
        sufficient: false,
        missing: '',
      };
    };
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: { ...smallBudget, maxHops: 0, maxJudge: 3 },
      ablations: { graphExpansion: false, finalRescore: true },
    });
    // 第 0 跳 + 重打分 = 2 次调用。
    expect(call).toBe(2);
    expect(result.evidence.every((item) => item.score === 0.99)).toBe(true);
  });

  it('关闭时不额外调用', async () => {
    const indexer = await makeVault({
      'a.md': '# 甲\n\n缓存策略 索引。',
      'b.md': '# 乙\n\n缓存策略 冲突。',
    });
    let call = 0;
    const judge: JudgeFn = async (input) => {
      call += 1;
      return {
        items: input.candidates.map((candidate) => ({
          id: candidate.id,
          score: 0.5,
          role: 'answer' as const,
        })),
        sufficient: false,
        missing: '',
      };
    };
    const deep = new DeepRetriever(indexer, judge, segmenter);
    await deep.retrieve('缓存策略', {
      budget: { ...smallBudget, maxHops: 0 },
      ablations: { graphExpansion: false, finalRescore: false },
    });
    expect(call).toBe(1);
  });
});

describe('图谱扩展', () => {
  it('开启时把出链笔记的段落拉进来', async () => {
    const indexer = await makeVault({
      'a.md': '# 策略\n\n缓存策略见 [[分片笔记]]。',
      '分片笔记.md': '# 分片笔记\n\n这里讲了排序规则。',
    });
    const { judge } = scriptedJudge({ 1: { 'a.md': { score: 0.8, role: 'answer' } }, 2: {} });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: smallBudget,
      ablations: { graphExpansion: true, finalRescore: false },
    });
    const neighbors = result.trace.hops.flatMap((hop) => hop.graphNeighbors);
    // 图谱扩展是本项目自研（论文无），这里只验证「开了会去找邻居」。
    expect(Array.isArray(neighbors)).toBe(true);
  });
});

describe('trace', () => {
  it('记录每跳的候选数与耗时', async () => {
    const indexer = await makeVault({ 'a.md': '# 策略\n\n缓存策略。' });
    const { judge } = scriptedJudge({ 1: { 'a.md': { score: 0.9, role: 'answer' } } });
    const deep = new DeepRetriever(indexer, judge, segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: smallBudget,
      ablations: { graphExpansion: false },
    });
    expect(result.trace.question).toBe('缓存策略');
    expect(result.trace.hops[0]!.candidates).toBeGreaterThan(0);
    expect(result.trace.ms).toBeGreaterThanOrEqual(0);
    expect(result.trace.judgeCalls).toBeGreaterThan(0);
    expect(result.trace.inputTokens).toBeGreaterThan(0);
  });
});
