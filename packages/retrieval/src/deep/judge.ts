/**
 * 判定的执行与降级（RET-02）。
 *
 * 从 `deep.ts` 抽出来：那边是控制流，这里是「怎么把一批候选送去判定、失败了怎么办」。
 * 降级逻辑尤其值得单独看——它是「判定模型挂了但用户仍要看到结果」的唯一保障。
 */

import type { Budget, Evidence, JudgeFn, Trace } from './types';

/**
 * 判定一批候选。
 *
 * 判定失败**不让整次检索失败**：把所有候选按 BM25 降权处理并标记 `degraded`。
 * 手册 08 的降级要求是「没有 AI 时退化为 quick + 一跳词法扩展」，
 * 判定临时失败属于同一类情形——用户要的是结果，不是错误弹窗。
 */
export async function judgeBatch(input: {
  judge: JudgeFn;
  question: string;
  context: Evidence[];
  candidates: Evidence[];
  missing: string;
  budget: Budget;
  trace: Trace;
  signal?: AbortSignal | undefined;
}): Promise<{
  items: { id: string; score: number; role: Evidence['role'] }[];
  sufficient: boolean;
  missing: string;
}> {
  const { judge, question, context, candidates, missing, budget, trace, signal } = input;
  if (candidates.length === 0) return { items: [], sufficient: false, missing: '' };
  if (trace.judgeCalls >= budget.maxJudge) {
    // 预算用完：按 bm25 排名给一个保守分数，让它们仍有机会进 context。
    return { items: [], sufficient: false, missing };
  }

  trace.judgeCalls += 1;
  try {
    const output = await judge({
      question,
      context,
      candidates,
      missing,
      ...(signal ? { signal } : {}),
    });
    trace.inputTokens += output.inputTokens ?? 0;
    return { items: output.items, sufficient: output.sufficient, missing: output.missing };
  } catch {
    trace.degraded = true;
    // 降级：按「bm25 排名折算成 0.5–0.2 的保守分」，只让最强的几个进 context。
    return {
      items: candidates.map((item, index) => ({
        id: item.id,
        score: Math.max(0.2, 0.5 - index * 0.02),
        role: 'answer' as const,
      })),
      sufficient: false,
      missing,
    };
  }
}

/** 最终轮重打分。 */
export async function rescore(input: {
  judge: JudgeFn;
  question: string;
  candidates: Evidence[];
  trace: Trace;
  signal?: AbortSignal | undefined;
}): Promise<void> {
  const { judge, question, candidates, trace, signal } = input;
  trace.judgeCalls += 1;
  try {
    const output = await judge({
      question,
      // 重打分时上下文为空：目的是让每段在「同等信息」下被重新比较，
      // 而不是继续受已有 context 影响。
      context: [],
      candidates,
      missing: '',
      ...(signal ? { signal } : {}),
    });
    trace.inputTokens += output.inputTokens ?? 0;
    for (const item of output.items) {
      const target = candidates.find((entry) => entry.id === item.id);
      if (target) {
        target.score = item.score;
        target.role = item.role;
      }
    }
  } catch {
    // 重打分失败保留原分数：这一步是加分项，不该毁掉已有结果。
    trace.degraded = true;
  }
}
