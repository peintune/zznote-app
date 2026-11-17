/**
 * 检索评测的指标计算（RET-03）。
 *
 * 全部是纯函数：输入「每题的标准答案（证据级 gold）」与「检索器返回的路径序列」，
 * 输出一组指标。这样评测逻辑本身可以被单测，而数据集与真实笔记无关——
 * 手册 08 要求「改检索的 PR 必须附评测结果」，前提是**指标算法稳定且可复核**。
 *
 * ## 为什么是「证据级」而不是「文档级」
 *
 * 一道多跳题的标准答案是**若干篇不同笔记**（桥接段 + 答案段）。如果只标 1 篇，
 * 多跳题就会退化成单跳题，deep 模式的优势完全测不出来。所以 `gold` 是路径数组，
 * Recall@k 的 k 指「取回的文件数」，命中数指「命中了 gold 里的几个不同文件」。
 */

/** 一道评测题。 */
export interface EvalQuestion {
  /** 稳定 id，用于跨 run 对比同一题的表现。 */
  id: string;
  /** 问题原文。 */
  query: string;
  /**
   * 标准答案涉及的文件（相对路径，正斜杠）。
   *
   * 多跳题要有多个；单跳题 1 个。**顺序无关**，评测只看集合。
   */
  gold: string[];
  /** 题目类型，用于分类统计（手册 08 要求「近义词题不能退步」）。 */
  kind: 'single' | 'multi-hop' | 'synonym';
  /** 备注：为什么这些是答案（人工标注时写，便于复核）。 */
  note?: string;
}

/** 一次检索的单题结果。 */
export interface EvalRun {
  /** 与 `EvalQuestion.id` 对应。 */
  id: string;
  kind: EvalQuestion['kind'];
  /** 检索器返回的文件路径，已按相关性从高到低排序。 */
  retrieved: string[];
  /** 耗时（毫秒），用于算 p50/p95。 */
  ms: number;
  /** 判定模型调用次数（deep 模式才有意义；quick 恒为 0）。 */
  judgeCalls: number;
  /** 输入 token 数（估算或真实值；quick 恒为 0）。 */
  inputTokens: number;
}

/** 分类汇总。 */
export interface KindSummary {
  /** 题数。 */
  count: number;
  recall5: number;
  recall10: number;
  /** 「gold 里的文件有几个进了 top10」的平均比例。多跳题看这个才有意义。 */
  coverage10: number;
}

/** 一次完整评测的汇总。 */
export interface EvalSummary {
  /** 总题数。 */
  count: number;
  recall5: number;
  recall10: number;
  coverage10: number;
  /** 二跳召回率：多跳题里「第一跳之外的那篇」也进 top10 的比例。 */
  hop2Recall: number;
  /** 平均判定调用次数（quick 为 0）。 */
  avgJudgeCalls: number;
  /** 平均输入 token。 */
  avgInputTokens: number;
  /** 延迟分位数（毫秒）。 */
  p50: number;
  p95: number;
  /** 按题型拆开。 */
  byKind: Record<EvalQuestion['kind'], KindSummary>;
}

/** 归一化路径：统一正斜杠、去前导 `./`，避免 `a/b.md` 与 `./a/b.md` 判成两个。 */
export function normalizePath(input: string): string {
  return input.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * Recall@k（文件级）。
 *
 * 定义：**该题是否至少命中一个 gold 文件**。这是「能不能搜到」的粗判，
 * 也是手册 08 的基线指标。多跳题的严格指标看 `coverageAt`。
 */
export function recallAt(run: EvalRun, gold: readonly string[], k: number): number {
  const top = new Set(run.retrieved.slice(0, k).map(normalizePath));
  return gold.some((path) => top.has(normalizePath(path))) ? 1 : 0;
}

/**
 * Coverage@k：gold 文件中有多少比例进了 top-k。
 *
 * 多跳题必须看这个：只命中桥接段却漏掉答案段，`recallAt` 会给 1 分，
 * 但实际答不出问题。
 */
export function coverageAt(run: EvalRun, gold: readonly string[], k: number): number {
  if (gold.length === 0) return 0;
  const top = new Set(run.retrieved.slice(0, k).map(normalizePath));
  const hit = gold.filter((path) => top.has(normalizePath(path))).length;
  return hit / gold.length;
}

/**
 * 二跳召回：多跳题里「非第一个 gold」的命中比例。
 *
 * 手册 08 的验收是「deep 必须在多跳题上明显优于基线」，那看的正是这个数——
 * 第一个 gold 通常是最容易搜到的那篇，能不能把远端的桥接篇也捞出来才是 deep 的价值。
 */
export function hop2Recall(run: EvalRun, gold: readonly string[], k: number): number | null {
  if (gold.length < 2) return null;
  const top = new Set(run.retrieved.slice(0, k).map(normalizePath));
  const rest = gold.slice(1);
  const hit = rest.filter((path) => top.has(normalizePath(path))).length;
  return hit / rest.length;
}

/** 计算分位数（线性插值，与常见监控系统口径一致）。 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const position = ((sorted.length - 1) * p) / 100;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower]!;
  const weight = position - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

/** 汇总一批单题结果。`questions` 用来补全「检索器完全没返回」的题（它们也该计入分母）。 */
export function summarize(
  questions: readonly EvalQuestion[],
  runs: readonly EvalRun[],
): EvalSummary {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const kinds: EvalQuestion['kind'][] = ['single', 'multi-hop', 'synonym'];

  // 没跑出结果的题按「全没命中」计入：否则删掉难例就能刷分。
  const paired = questions.map((question) => ({
    question,
    run:
      byId.get(question.id) ??
      ({
        id: question.id,
        kind: question.kind,
        retrieved: [],
        ms: 0,
        judgeCalls: 0,
        inputTokens: 0,
      } satisfies EvalRun),
  }));

  const byKind = {} as Record<EvalQuestion['kind'], KindSummary>;
  for (const kind of kinds) {
    const subset = paired.filter((item) => item.question.kind === kind);
    byKind[kind] = {
      count: subset.length,
      recall5: mean(subset.map((item) => recallAt(item.run, item.question.gold, 5))),
      recall10: mean(subset.map((item) => recallAt(item.run, item.question.gold, 10))),
      coverage10: mean(subset.map((item) => coverageAt(item.run, item.question.gold, 10))),
    };
  }

  const hops = paired
    .map((item) => hop2Recall(item.run, item.question.gold, 10))
    .filter((value): value is number => value !== null);
  const latencies = runs.map((run) => run.ms);

  return {
    count: paired.length,
    recall5: mean(paired.map((item) => recallAt(item.run, item.question.gold, 5))),
    recall10: mean(paired.map((item) => recallAt(item.run, item.question.gold, 10))),
    coverage10: mean(paired.map((item) => coverageAt(item.run, item.question.gold, 10))),
    hop2Recall: mean(hops),
    avgJudgeCalls: mean(runs.map((run) => run.judgeCalls)),
    avgInputTokens: mean(runs.map((run) => run.inputTokens)),
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    byKind,
  };
}

/** 两个 run 的对比（手册 08：deep 要在多跳题上明显优于基线，近义词题不能退步）。 */
export interface Comparison {
  /** 指标名 → 差值（`candidate - baseline`）。正数表示 candidate 更好（延迟除外）。 */
  delta: Record<string, number>;
  /** 是否满足手册 08 的两条验收。 */
  pass: boolean;
  /** 未通过的具体原因（空数组表示全过）。 */
  reasons: string[];
}

/** 多跳题 Recall@10 与 Coverage@10 至少提升这么多才算「明显」。 */
export const MULTI_HOP_MIN_GAIN = 0.1;
/** 近义词题 Recall@10 允许的最大退步。 */
export const SYNONYM_MAX_DROP = 0.02;

/**
 * 对比两次评测。
 *
 * baseline 一般是 quick（纯 BM25），candidate 是 deep。
 * 门槛值是**有意的保守设定**：多跳 +10 个点是「明显」的下限；
 * 近义词允许 2 个点退步，因为 deep 的扩展词对近义词偶有噪声。
 */
export function compare(baseline: EvalSummary, candidate: EvalSummary): Comparison {
  const delta: Record<string, number> = {
    recall5: candidate.recall5 - baseline.recall5,
    recall10: candidate.recall10 - baseline.recall10,
    coverage10: candidate.coverage10 - baseline.coverage10,
    hop2Recall: candidate.hop2Recall - baseline.hop2Recall,
    'multiHop.recall10':
      candidate.byKind['multi-hop'].recall10 - baseline.byKind['multi-hop'].recall10,
    'multiHop.coverage10':
      candidate.byKind['multi-hop'].coverage10 - baseline.byKind['multi-hop'].coverage10,
    'synonym.recall10': candidate.byKind.synonym.recall10 - baseline.byKind.synonym.recall10,
    avgJudgeCalls: candidate.avgJudgeCalls - baseline.avgJudgeCalls,
    avgInputTokens: candidate.avgInputTokens - baseline.avgInputTokens,
    p50: candidate.p50 - baseline.p50,
    p95: candidate.p95 - baseline.p95,
  };

  const reasons: string[] = [];
  if (delta['multiHop.recall10']! < MULTI_HOP_MIN_GAIN) {
    reasons.push(
      `多跳 Recall@10 提升 ${(delta['multiHop.recall10']! * 100).toFixed(1)} 个点，未达 ${MULTI_HOP_MIN_GAIN * 100} 个点`,
    );
  }
  if (delta['synonym.recall10']! < -SYNONYM_MAX_DROP) {
    reasons.push(
      `近义词 Recall@10 退步 ${(-delta['synonym.recall10']! * 100).toFixed(1)} 个点，超过允许的 ${SYNONYM_MAX_DROP * 100} 个点`,
    );
  }

  return { delta, pass: reasons.length === 0, reasons };
}
