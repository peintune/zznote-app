/**
 * 「问笔记」问答（AI-05、AI-15）。
 *
 * - `citations.ts`：`[n]` 引用的解析与渲染片段（编号越界要退化成文字）
 * - `ask.ts`：检索 → 渲染证据 → `qa_answer` → 解析引用的管线
 * - `history.ts` / `rewrite.ts`：准备对话历史和追问检索词
 */

export {
  citationCoverage,
  parseCitations,
  parseIndexList,
  segmentAnswer,
  splitSentences,
} from './citations';
export type { AnswerSegment, Citation, CitationSource } from './citations';
export { askNotes, renderEvidence } from './ask';
export type { AskDeps, AskEvidence, AskRetrieval, AskResult, AskRetriever, AskTrace } from './ask';
export {
  ASK_HISTORY_ASSISTANT_CHARS,
  ASK_HISTORY_MAX_TURNS,
  ASK_HISTORY_TOTAL_CHARS,
  prepareAskHistory,
} from './history';
export type { AskHistoryTurn } from './history';
export {
  ASK_REWRITE_HISTORY_TURNS,
  ASK_REWRITE_MAX_CHARS,
  ASK_REWRITE_SHORT_QUESTION_CHARS,
  ASK_REWRITE_TIMEOUT_MS,
  rewriteAskQuestion,
  shouldRewriteQuestion,
} from './rewrite';
export type { AskRewriteOptions } from './rewrite';

export { askEmptyHintFor, askTitleFor, decideMode } from './mode';
export type { AskMode, ModeInput } from './mode';
