/**
 * 用 JEV 判定接口实现检索层的 `JudgeFn`（AI-14）。
 *
 * 与 `ai-judge.ts`（聊天模型判定）满足同一个接口，由 `ask-service` 按判定服务的
 * 类型二选一。检索层（`packages/retrieval`）一行都没改。
 *
 * ## 这个接口给不了什么，适配层怎么处理
 *
 * JEV 只返回每个候选一个 0–1 的 `noul` 分数。聊天判定多出来的三样东西它都没有：
 *
 * | 聊天判定有 | JEV | 适配层的做法 |
 * |---|---|---|
 * | `role = bridge` | 无 | 分数 ≥ 门槛记 `answer`，其余 `irrelevant`。**不编造 bridge** |
 * | `sufficient` | 无 | 恒为 `false`：不让「模型说够了」提前停，由 `maxHops` 兜底 |
 * | `missing` | 无 | 恒为空串 |
 *
 * 多跳不依赖 `bridge`：下一跳的种子是上一跳入选 context 的段落，按**分数**取前几个
 * （`deep.ts` 的 `seeds`）。patsnap-poc 的做法相同——分数高于门槛的前 2 个当种子。
 * `shouldStop` 里「有 bridge 就不停」的规则在这里不会触发，这是有意的：没有 bridge
 * 信号，就只剩「没有新增」与「预算用尽」两个停止条件。
 *
 * ## 分批
 *
 * 接口一批最多 12 条。检索层单跳最多送 24 条候选（第 0 跳 `hop0Candidates`），所以这里
 * 自己切批、并行发出再按原顺序拼回——对检索层，它仍是「一次判定一批」。
 * 并行而不是串行：串行 2 批就是 2 倍等待，而这正是用户抱怨"慢"的地方。
 *
 * ## 失败
 *
 * 任何一批失败整次判定抛错，**不返回部分分数**。部分分数会让没打分的候选看起来像
 * 「被判为无关」；抛错则由 `DeepRetriever` 走降级并把 `trace.degraded` 置真，
 * 界面才会提示「本次为快速检索」。
 */

import {
  SYSTEMONE_MAX_CANDIDATES,
  SystemOneError,
  scoreWithSystemOne,
  type SystemOneOptions,
} from '@zznote/ai';
import type { Evidence, JudgeFn, JudgeInput, JudgeOutput } from '@zznote/retrieval';

/** `answer` / `irrelevant` 的分界，也是检索层 `budget.threshold` 在这个判定器下的取值。 */
export const SYSTEMONE_THRESHOLD = 0.5;

/** 判定服务的连接信息（来自 `AiSettings.credentials('judge')`）。 */
export interface SystemOneTarget {
  endpoint: string;
  model: string;
  key: string;
  timeout: number;
}

/** 注入的打分函数（测试用；生产环境是 `scoreWithSystemOne`）。 */
export type ScoreFn = (options: SystemOneOptions) => Promise<number[]>;

export interface SystemOneJudgeDeps {
  target: SystemOneTarget;
  /** 默认 `scoreWithSystemOne`。 */
  score?: ScoreFn;
  /** 用户取消提问时中断所有在途请求。 */
  signal?: AbortSignal;
}

/**
 * 构造一个判定函数。**每次提问构造一个新的**（与 `createAiJudge` 同一约定：
 * 熔断状态挂在实例上，不会把上一次提问的故障带进这一次）。
 */
export function createSystemOneJudge(deps: SystemOneJudgeDeps): JudgeFn {
  const score = deps.score ?? scoreWithSystemOne;
  /** 第一次失败的原因；有值表示服务不可用，后续调用直接抛，不再各等一次超时。 */
  let unavailable: Error | null = null;

  return async (input: JudgeInput): Promise<JudgeOutput> => {
    if (unavailable) throw unavailable;

    const batches = chunk(input.candidates, SYSTEMONE_MAX_CANDIDATES);
    // 取消信号：判定输入自带的优先（检索层传的就是本次提问的信号），否则用注入的。
    const signal = input.signal ?? deps.signal;
    try {
      const scored = await Promise.all(
        batches.map((batch) =>
          score({
            ...deps.target,
            query: input.question,
            candidates: batch.map((item) => item.text),
            ...(signal ? { signal } : {}),
          }),
        ),
      );
      const scores = scored.flat();
      // 防御：打分函数承诺「与候选同序同数」，但它是注入点，不信任。
      if (scores.length !== input.candidates.length) {
        throw new SystemOneError('判定服务返回的分数数量与候选不一致。');
      }
      return {
        items: input.candidates.map((item, index) => toItem(item, scores[index] ?? 0)),
        sufficient: false,
        missing: '',
        inputTokens: estimateTokens(input),
      };
    } catch (caught) {
      unavailable = caught instanceof Error ? caught : new Error(String(caught));
      throw unavailable;
    }
  };
}

function toItem(item: Evidence, score: number): JudgeOutput['items'][number] {
  return {
    id: item.id,
    score,
    role: score >= SYSTEMONE_THRESHOLD ? 'answer' : 'irrelevant',
  };
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    out.push(items.slice(index, index + size));
  return out;
}

/** 粗估输入 token（只用于成本统计，不做决策）：中文约 1 token/字，其余约 4 字符/token。 */
function estimateTokens(input: JudgeInput): number {
  const text = input.question + input.candidates.map((item) => item.text).join('');
  let chinese = 0;
  for (const char of text) if (/[一-鿿]/.test(char)) chinese += 1;
  return Math.round(chinese + (text.length - chinese) / 4);
}
