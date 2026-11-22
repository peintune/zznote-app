/** 会话提问事务与互斥；不依赖 Electron，历史始终从主进程存储取得。 */
import { ZZ_ERROR_CODES, ZzError, type ConversationMessage } from '@zznote/shared';
import type { AskHistoryTurn } from '@zznote/ai';

import type { AskOutcome, AskScope } from './ask-service';
import type { ConversationStore } from './conversations/store';

type RunAsk = (history: AskHistoryTurn[], onText: (full: string) => void) => Promise<AskOutcome>;

export class ConversationAsks {
  private readonly busy = new Map<string, string>();

  constructor(private readonly store: ConversationStore) {}

  private assertIdle(id: string): void {
    if (this.busy.has(id)) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_CONVERSATION_BUSY, '会话正在提问，请先停止。');
    }
  }

  rename(vaultId: string, id: string, title: string): void {
    this.store.assertExists(vaultId, id);
    this.assertIdle(id);
    this.store.rename(vaultId, id, title);
  }

  delete(vaultId: string, id: string): void {
    this.store.assertExists(vaultId, id);
    this.assertIdle(id);
    this.store.delete(vaultId, id);
  }

  clear(vaultId: string): number {
    if ([...this.busy.values()].includes(vaultId)) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_CONVERSATION_BUSY, '有会话正在提问，请先停止。');
    }
    return this.store.clear(vaultId);
  }

  async run(
    vaultId: string,
    id: string,
    question: string,
    scope: AskScope | null,
    mode: 'search' | 'answer',
    run: RunAsk,
  ): Promise<AskOutcome & { conversationId: string; messageId: number }> {
    if (!question.trim()) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '请输入问题。');
    }
    this.store.assertExists(vaultId, id);
    this.assertIdle(id);
    const history = this.store.history(vaultId, id);
    this.busy.set(id, vaultId);
    let partial = '';
    try {
      let result: AskOutcome;
      try {
        result = await run(history, (full) => {
          partial = full.slice(0, 64000);
        });
      } catch (error) {
        const status: ConversationMessage['status'] =
          error instanceof ZzError && error.code === ZZ_ERROR_CODES.ZZ_AI_CANCELLED
            ? 'cancelled'
            : 'failed';
        this.store.appendTurn(vaultId, id, {
          question,
          answer: status === 'cancelled' ? partial : '',
          status,
          scope,
          sources: [],
          meta: { mode, degraded: false, rewritten: null, timings: null },
        });
        throw error;
      }
      const messageId = this.store.appendTurn(vaultId, id, {
        question,
        answer: result.answer,
        status: 'done',
        scope,
        sources: result.sources,
        meta: {
          mode: result.mode,
          degraded: result.degraded,
          rewritten: result.rewritten,
          timings: result.timings,
          trace: result.trace,
        },
      });
      return { ...result, conversationId: id, messageId };
    } finally {
      this.busy.delete(id);
    }
  }
}
