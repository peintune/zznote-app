import { PromptRegistry } from '../prompt';
import type { ChatMessage } from '../types';

import { prepareAskHistory, type AskHistoryTurn } from './history';

export const ASK_REWRITE_HISTORY_TURNS = 2;
export const ASK_REWRITE_TIMEOUT_MS = 8000;
export const ASK_REWRITE_SHORT_QUESTION_CHARS = 20;
export const ASK_REWRITE_MAX_CHARS = 200;

const FOLLOW_UP_WORDS = ['它', '这个', '那个', '上面', '刚才', '还有', '那么', '呢'];

export interface AskRewriteOptions {
  history: readonly AskHistoryTurn[];
  generate: (messages: ChatMessage[], signal: AbortSignal) => Promise<string>;
  signal?: AbortSignal;
}

export function shouldRewriteQuestion(
  question: string,
  history: readonly AskHistoryTurn[],
): boolean {
  const trimmed = question.trim();
  return (
    history.length > 0 &&
    trimmed !== '' &&
    (Array.from(trimmed).length <= ASK_REWRITE_SHORT_QUESTION_CHARS ||
      FOLLOW_UP_WORDS.some((word) => trimmed.includes(word)))
  );
}

/** 改写只用于检索。模型失败或超时时，用最近一轮的问题补充检索词。 */
export async function rewriteAskQuestion(
  question: string,
  { history, generate, signal: callerSignal }: AskRewriteOptions,
): Promise<string | null> {
  callerSignal?.throwIfAborted();
  const previous = history.at(-1);
  if (!previous || !shouldRewriteQuestion(question, history)) return null;

  const current = question.trim();
  const messages = new PromptRegistry().buildMessages('ask_rewrite', { question: current });
  messages.splice(-1, 0, ...prepareAskHistory(history.slice(-ASK_REWRITE_HISTORY_TURNS)));

  const timeout = new AbortController();
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout.signal]) : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), ASK_REWRITE_TIMEOUT_MS);
  let onAbort: (() => void) | undefined;
  try {
    // 主动结束等待，避免模型服务忽略 signal 时卡住后续检索。
    const reply = await new Promise<string>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      void generate(messages, signal).then(resolve, reject);
    });
    signal.throwIfAborted();
    const rewritten = reply.trim();
    if (
      rewritten !== '' &&
      !/[\r\n\u2028\u2029]/u.test(rewritten) &&
      Array.from(rewritten).length <= ASK_REWRITE_MAX_CHARS
    ) {
      return rewritten;
    }
  } catch {
    callerSignal?.throwIfAborted();
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }

  return `${previous.question.trim()} ${current}`;
}
