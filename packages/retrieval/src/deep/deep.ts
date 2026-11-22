/**
 * SAG2 式深度检索主循环（RET-02）。
 *
 * ## 算法（手册 08，已按 ADR 0009 校正）
 *
 * ```
 * hop 0: C0 = quick(q, top=hop0Candidates)
 *        判定(C0) → 取 score ≥ threshold 的 top contextTop 进 context
 * hop h: seeds = 本轮新入 context 的段落（按分数）
 *        terms = 扩展词(seeds)           ← 论文 Eq.2/3（省略 g_q）
 *        + 图谱邻居（本项目扩展，论文无）
 *        Ch = 用 terms 检索 + 邻居段落 → 去掉见过的 → 取 maxCandidatesPerHop
 *        判定(Ch, context) → 入选
 *        sufficient 且非「还有 bridge」→ 停
 * 终排: 重打分（自研，ADR 0009 决定 5）→ 按 (-score, bm25) 取 finalTop
 * ```
 *
 * ## 三个必须做对的地方
 *
 * 1. **`role=bridge` 要进 seeds**。它本身没答案，但它是通往下一跳的唯一路径。
 *    sag2zh 的边界 ③ 就是「单候选判定把看起来冗余的桥接段判成 0 分」，
 *    导致多跳题永远走不到第二跳。
 * 2. **`sufficient` 不能一见就停**。如果本轮有 bridge 段落被选中，说明还有下一跳可走，
 *    此时 `sufficient=true` 往往是模型没意识到上下文还能扩展。这条是本项目对论文的
 *    保守化处理，写在 `shouldStop` 里可单独关闭。
 * 3. **最终轮要重打分**（论文明确「Earlier candidates are rescored」）。
 *    第一跳的候选是在「没有后续证据」的上下文里判的，不重打分会被永久判死。
 */

import type { SearchScope, VaultIndexer } from '@zznote/index';

import type { Retriever, Hit } from '../retriever';
import { shouldStop } from './deep-internal';
import { judgeBatch, rescore } from './judge';
import { toEvidence, type SearchHitLike } from './evidence';
import { computeTerms, gather, type Segmenter } from './hops';
import {
  DEFAULT_ABLATIONS,
  DEFAULT_BUDGET,
  type Ablations,
  type Budget,
  type Evidence,
  type JudgeFn,
  type Trace,
  type TraceHop,
} from './types';

/** 深度检索的选项。 */
export interface DeepOptions {
  budget?: Partial<Budget>;
  ablations?: Partial<Ablations>;
  signal?: AbortSignal;
  /**
   * 检索范围（AI-12）。**第 0 跳、扩展词检索、图谱邻居三处都要用同一个**：
   * 只限制第 0 跳的话，范围外的段落会从后两条旁路进来，
   * 「只问这一篇」就会拿到别的笔记的内容。
   */
  scope?: SearchScope;
  /** 进度回调（界面展示「检索过程」用）。 */
  onHop?: (hop: TraceHop, evidence: Evidence[]) => void;
  /** 真实候选与当前选用集合，不含正文，供宿主推送本地 UI。 */
  onProgress?: (event: { phase: 'candidate' | 'selected'; hop: number; paths: string[] }) => void;
}

/** 深度检索结果。 */
export interface DeepResult {
  /** 终排后的证据（交给 `qa_answer` 的 context）。 */
  evidence: Evidence[];
  trace: Trace;
}

/** 深度检索器。 */
export class DeepRetriever {
  readonly mode = 'deep';

  constructor(
    private readonly indexer: VaultIndexer,
    private readonly judge: JudgeFn,
    /** 分词器必须与建索引同一个实现（手册 03 / ADR 0005）。 */
    private readonly segmenter: Segmenter,
  ) {}

  /** 检索。`judge` 抛错时**降级**为一跳纯词法扩展（手册 08 的降级要求）。 */
  async retrieve(question: string, options: DeepOptions = {}): Promise<DeepResult> {
    options.signal?.throwIfAborted();
    const budget = { ...DEFAULT_BUDGET, ...options.budget };
    const ablations = { ...DEFAULT_ABLATIONS, ...options.ablations };
    const startedAt = Date.now();

    const trace: Trace = {
      question,
      hops: [],
      sufficient: false,
      degraded: false,
      judgeCalls: 0,
      inputTokens: 0,
      ms: 0,
    };

    /** 已见过的段落（chunkId 唯一）。 */
    const seen = new Map<number, Evidence>();
    /**
     * 本次检索的候选暂存（`absorb` 与终排都从这里取完整 Evidence）。
     *
     * **必须每次 retrieve 新建**，不能做成实例字段：做成字段会跨查询累积，
     * 于是第二题拿到的是「第一题的候选 + 自己的」——评测里表现为
     * 「所有题返回同一批段落」（实测踩到过，Recall 从 78% 掉到 21%）。
     */
    const pending = new Map<string, Evidence>();
    /** 选中的证据（按判定分数）。 */
    const context: Evidence[] = [];

    // ── hop 0：直接检索 ──
    const hop0 = await this.search(question, budget.hop0Candidates, options.scope);
    const hop0Evidence = hop0.map((hit, index) => toEvidence(hit, 0, index));
    for (const item of hop0Evidence) {
      seen.set(item.chunkId, item);
      // 必须登记进 pending，否则 `absorb` 取不到完整 Evidence，第 0 跳永远进不了 context。
      pending.set(item.id, item);
    }

    let state = await this.runHop({
      question,
      hop: 0,
      context,
      candidates: hop0Evidence,
      terms: [],
      neighbors: [],
      missing: '',
      budget,
      ablations,
      trace,
      options,
      pending,
    });

    // ── hop 1..maxHops ──
    for (let hop = 1; hop <= budget.maxHops; hop += 1) {
      if (this.shouldStop(state.judged, context, state.hopTrace, budget)) break;

      // 本轮新入 context 的段落（上一轮加入的）作为 seed。
      const seeds = context
        .filter((item) => item.hop === hop - 1)
        .sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
        .slice(0, budget.seedTop);
      if (seeds.length === 0) break;

      const terms = await computeTerms(this.indexer, this.segmenter, question, seeds, budget);
      const { candidates, neighbors } = await gather(
        { indexer: this.indexer, pending, scope: options.scope },
        question,
        terms,
        seeds,
        budget,
        ablations,
        seen,
      );

      state = await this.runHop({
        question,
        hop,
        context,
        candidates,
        terms: terms.map((term) => term.term),
        neighbors,
        missing: state.judged.missing,
        budget,
        ablations,
        trace,
        options,
        pending,
      });
      // 第 1 跳之后没有任何新候选：记录已产出（供界面解释「为什么停」），然后退出。
      if (candidates.length === 0) break;
    }

    // ── 终排：重打分（自研，见 ADR 0009 决定 5）──
    if (ablations.finalRescore && context.length > 1 && trace.judgeCalls < budget.maxJudge) {
      await rescore({
        judge: this.judge,
        question,
        candidates: context,
        trace,
        signal: options.signal,
      });
    }

    trace.ms = Date.now() - startedAt;
    // 终排的候选池 = **所有被检索到过的段落**，判定分数只用来 re-rank，不是过滤。
    //
    // 为什么不能只从 context 取：`contextTop` 是「下一跳的上下文窗口」，
    // 用它当最终结果会把多跳题的多篇 gold 截掉（评测实测 deep Recall 低于 quick）。
    // 为什么也不能只从「被判过的候选」取：判定每跳只看 12 段，第 0 跳剩下的段落
    // 与后续跳新检到但还没判的段落都该有机会——它们有 BM25 分，只是没被判定。
    //
    // 未判定的段落 `score === null`，排序时按「BM25 归一化后 × 0.6」折算，
    // 保证「被判定的高分段落」仍排在前面，但未判定的不会被直接丢弃（兜底）。
    const evidence = finalize([...pending.values()], budget.finalTop);
    options.signal?.throwIfAborted();
    // 图谱查询可能在预算裁剪前收集更多实际命中；报告整个终排池，不改排序。
    options.onProgress?.({
      phase: 'candidate',
      hop: trace.hops.at(-1)?.hop ?? 0,
      paths: [...new Set([...pending.values()].map((item) => item.path))],
    });
    options.onProgress?.({
      phase: 'selected',
      hop: trace.hops.at(-1)?.hop ?? 0,
      paths: [...new Set(evidence.map((item) => item.path))],
    });
    return { evidence, trace };
  }

  /**
   * 执行一跳：判定 → 入选 → 记录 trace。
   *
   * 抽出来是因为第 0 跳与后续跳的流程**完全相同**（判定、按阈值入选、写 trace、
   * 通知回调），唯一差别是候选从哪来。写成两份会让「入选逻辑改了但只改了一处」
   * 这类 bug 极难发现。
   */
  private async runHop(input: {
    question: string;
    hop: number;
    context: Evidence[];
    candidates: Evidence[];
    terms: string[];
    neighbors: string[];
    missing: string;
    budget: Budget;
    ablations: Ablations;
    trace: Trace;
    options: DeepOptions;
    pending: Map<string, Evidence>;
  }): Promise<{
    judged: { sufficient: boolean; missing: string };
    hopTrace: TraceHop;
  }> {
    input.options.signal?.throwIfAborted();
    input.options.onProgress?.({
      phase: 'candidate',
      hop: input.hop,
      paths: [...new Set(input.candidates.map((item) => item.path))],
    });
    const judged = await judgeBatch({
      judge: this.judge,
      question: input.question,
      context: input.context,
      candidates: input.candidates,
      missing: input.missing,
      budget: input.budget,
      trace: input.trace,
      signal: input.options.signal,
    });

    const hopTrace: TraceHop = {
      hop: input.hop,
      terms: input.terms,
      graphNeighbors: input.neighbors,
      candidates: input.candidates.length,
      judgeCalls: input.trace.judgeCalls,
      missing: judged.missing,
      added: this.absorb(judged, input.budget, input.context, input.hop, input.pending),
    };

    input.trace.hops.push(hopTrace);
    input.trace.sufficient = judged.sufficient;
    input.options.onHop?.(hopTrace, [...input.context]);
    return { judged: { sufficient: judged.sufficient, missing: judged.missing }, hopTrace };
  }

  /** quick 检索（直接走索引）。 */
  private async search(
    query: string,
    limit: number,
    scope?: SearchScope,
  ): Promise<SearchHitLike[]> {
    return this.indexer.search(query, limit, scope);
  }

  /**
   * 把判定结果写回候选并选出进入 context 的段落，返回新增数量。
   *
   * `hop` 必须在这里更新为「入选的那一跳」：`Evidence.hop` 记的是**首次被检索到**
   * 的跳数，而 seeds 需要的是「上一跳新加入 context 的段落」。
   * 两者混用会让 seeds 永远为空 → 扩展词算不出来 → 多跳直接失效（单测抓到的）。
   */
  private absorb(
    judged: { items: { id: string; score: number; role: Evidence['role'] }[] },
    budget: Budget,
    context: Evidence[],
    hop: number,
    pending: Map<string, Evidence>,
  ): number {
    const scored = judged.items
      .filter((item) => item.score >= budget.threshold)
      .sort((left, right) => right.score - left.score);

    // ① 先把**全部**合格候选的分数与角色记下来。
    //
    // 关键：`contextTop` 只是「送给下一跳的上下文窗口」，不是「最终结果的广度」。
    // 早先把两者混在一起（只把 top contextTop 记分），多跳题的三篇 gold 必然被截掉，
    // 导致 deep 的 Recall 反而低于 quick（评测实测到）。
    let added = 0;
    for (const item of scored) {
      const evidence = pending.get(item.id);
      if (!evidence) continue;

      // ② 分数与角色**总是**记下来：判定模型对这段的判断是真实信息，
      // 不该因为它没进 context 就丢掉（终排要用它）。
      const wasInContext = context.includes(evidence);
      evidence.score = item.score;
      evidence.role = item.role;
      if (!wasInContext) evidence.hop = hop;

      // ③ 只有前 `contextTop` 段进 context（供下一跳作 seeds 与判定上下文）。
      if (added < budget.contextTop && !wasInContext) {
        context.push(evidence);
        added += 1;
      }
    }
    return added;
  }

  /** 停止条件（纯函数实现见 `deep-internal.ts`，便于单独测）。 */
  private shouldStop(
    judged: { sufficient: boolean },
    context: Evidence[],
    lastHop: TraceHop,
    budget: Budget,
  ): boolean {
    return shouldStop({
      sufficient: judged.sufficient,
      context,
      lastHop,
      maxJudge: budget.maxJudge,
    });
  }
}

/**
 * 终排。
 *
 * 排序键 `(-score, bm25, firstRank)`：分数优先（判定模型最强），
 * 平局用 BM25（词面相关性），再平局用首次排名（先到先得）——
 * 与论文的「平局按首次检索 reciprocal rank 打破」一致。
 */
function finalize(pool: Evidence[], limit: number): Evidence[] {
  // BM25 是负数（FTS5 返回 -score，越小越相关），先归一化到 0–1 便于与判定分比较。
  const bm25s = pool.map((item) => Math.abs(item.bm25));
  const maxBm25 = Math.max(...bm25s, Number.EPSILON);

  /**
   * 参与排序的有效分。
   *
   * - 判定过的：直接用判定分（0–1）。
   * - 未判定过的：`BM25 归一化 × 0.6`。乘 0.6 是**有意的**：
   *   判定分代表「模型认为这段是答案」，比词频更强，所以同等条件下判定过的靠前；
   *   但不直接清零——未判定的段落仍是合法候选，清零等于把它们扔掉。
   */
  const effective = (item: Evidence): number =>
    item.score !== null ? item.score : (Math.abs(item.bm25) / maxBm25) * 0.6;

  return [...pool]
    .sort((left, right) => {
      const scoreDiff = effective(right) - effective(left);
      if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
      if (Math.abs(right.bm25 - left.bm25) > 1e-9) return right.bm25 - left.bm25;
      return left.firstRank - right.firstRank;
    })
    .slice(0, limit);
}

/** 让 `Retriever` 接口可用（quick 与 deep 在评测里同形）。 */
export function asRetriever(deep: DeepRetriever): Retriever {
  return {
    mode: deep.mode,
    async retrieve(query: string): Promise<Hit[]> {
      const result = await deep.retrieve(query);
      return result.evidence.map((item) => ({
        path: item.path,
        title: item.title,
        score: item.score ?? 0,
      }));
    },
  };
}
