/**
 * 「问笔记」问答（AI-05）。
 *
 * - `citations.ts`：`[n]` 引用的解析与渲染片段（编号越界要退化成文字）
 * - `ask.ts`：检索 → 渲染证据 → `qa_answer` → 解析引用的管线
 *
 * 多轮对话与对话记录存储不在本层（属界面/会话层）。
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

export { askEmptyHintFor, askTitleFor, decideMode } from './mode';
export type { AskMode, ModeInput } from './mode';
