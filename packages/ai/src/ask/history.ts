import type { ChatMessage } from '../types';

import { CITATION_PATTERN } from './citations';

export const ASK_HISTORY_MAX_TURNS = 6;
export const ASK_HISTORY_ASSISTANT_CHARS = 800;
export const ASK_HISTORY_TOTAL_CHARS = 8000;

/** 一轮已完成的问答，按发生顺序由调用方传入。 */
export interface AskHistoryTurn {
  question: string;
  answer: string;
}

/** 从最近一轮开始计算预算，按原顺序返回装得下的完整问答对。 */
export function prepareAskHistory(history: readonly AskHistoryTurn[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  let remaining = ASK_HISTORY_TOTAL_CHARS;
  for (const { question, answer } of history.slice(-ASK_HISTORY_MAX_TURNS).reverse()) {
    // 先去引用，再截断，避免在截断边界留下半个编号。
    const answerChars = Array.from(answer.replace(CITATION_PATTERN, '').trim()).slice(
      0,
      ASK_HISTORY_ASSISTANT_CHARS,
    );
    const turnChars = Array.from(question).length + answerChars.length;
    if (turnChars > remaining) break;
    messages.unshift(
      { role: 'user', content: question },
      { role: 'assistant', content: answerChars.join('') },
    );
    remaining -= turnChars;
  }
  return messages;
}
