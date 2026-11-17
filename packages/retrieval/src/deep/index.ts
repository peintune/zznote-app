/**
 * SAG2 式深度检索（RET-02）。
 *
 * - `types.ts`：证据/轨迹/预算/消融开关
 * - `expand.ts`：扩展词计算（论文 Eq.2/3 的本地简化，见 ADR 0009 差异 #7）
 * - `deep.ts`：主循环（hop 0 检索 → 判定 → 扩展 → 多跳 → 重打分）
 *
 * 用 AI 实现判定（`ai-judge`）在 `apps/desktop/src/main/retrieval/`：那边要引 `@zznote/ai`，
 * 而本包按依赖方向规则必须保持纯 Node（供 MCP 与评测脚本复用）。
 */

export { DeepRetriever, asRetriever } from './deep';
export type { DeepOptions, DeepResult } from './deep';
export { expandTerms } from './expand';
export type { ExpandOptions, ExpansionTerm } from './expand';
export { DEFAULT_ABLATIONS, DEFAULT_BUDGET } from './types';
export type {
  Ablations,
  Budget,
  Evidence,
  JudgeFn,
  JudgeInput,
  JudgeOutput,
  Trace,
  TraceHop,
} from './types';
