/**
 * AI 整理（AI-06）。
 *
 * - `related.ts`：相关笔记（**不调 LLM**，成本为零）
 * - `suggest.ts`：标签建议、摘要、收集箱归档（调 LLM，只产建议不写盘）
 *
 * 共同约束：手册 07 要求「任何修改都要用户确认」，所以本模块**只产出建议**，
 * 写盘由调用方在用户勾选后执行。
 */

export { WEIGHTS, findRelated, splitTitle } from './related';
export type { RelatedCandidate, RelatedHit, RelatedInput, RelatedSignal } from './related';
export { SUMMARY_MIN_CHARS, countChars, routeInbox, suggestTags, summarizeNote } from './suggest';
export type {
  RouteDeps,
  RouteSuggestion,
  Suggestion,
  SummarizeDeps,
  TagSuggestDeps,
} from './suggest';
