/** 会话提问事务与互斥；不依赖 Electron，历史始终从主进程存储取得。 */
import {
  ZZ_ERROR_CODES,
  ZzError,
  type AgentBatch,
  type AgentBatchReceipt,
  type LegacyAgentAction,
  type AskScope,
  type ConversationMessage,
  type IpcInput,
} from '@zznote/shared';
import type { AskHistoryTurn } from '@zznote/ai';

import type { AskOptions, AskOutcome } from './ask-service';
import type { ConversationStore, ConversationTurn } from './conversations/store';

type RunAsk = (history: AskHistoryTurn[], onText: (full: string) => void) => Promise<AskOutcome>;

function completedTurn(
  result: AskOutcome,
  question: string,
  scope: AskScope | null,
): ConversationTurn {
  return {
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
      ...(result.actions?.length ? { actions: result.actions } : {}),
      ...(result.webSources?.length ? { webSources: result.webSources } : {}),
    },
  };
}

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

  async applyAction(
    input: IpcInput<'ai.applyAgentAction'>,
    apply: (action: LegacyAgentAction) => Promise<void>,
  ): Promise<LegacyAgentAction> {
    const { vaultId, conversationId, messageId, actionIndex } = input;
    this.assertIdle(conversationId);
    const message = this.store.get(vaultId, conversationId).messages.at(-1);
    const meta = message?.meta;
    const action = meta?.actions?.[actionIndex];
    if (
      !action ||
      (action.kind !== 'move' && action.kind !== 'report') ||
      message?.id !== messageId ||
      message.status !== 'done' ||
      meta?.mode !== 'agent' ||
      meta.appliedActions?.includes(actionIndex)
    ) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '这项文件操作已执行或失效。');
    }
    this.busy.set(conversationId, vaultId);
    try {
      await apply(action);
      this.store.saveAssistantMeta(vaultId, conversationId, messageId, {
        ...meta,
        appliedActions: [...(meta.appliedActions ?? []), actionIndex],
      });
      return action;
    } finally {
      this.busy.delete(conversationId);
    }
  }

  async applyBatch(
    input: IpcInput<'ai.applyAgentBatch'>,
    apply: (
      plan: AgentBatch,
      prior: AgentBatchReceipt | undefined,
      save: (receipt: AgentBatchReceipt) => void,
    ) => Promise<AgentBatchReceipt>,
  ): Promise<AgentBatchReceipt> {
    const { vaultId, conversationId, messageId, actionIndex } = input;
    this.assertIdle(conversationId);
    const message = this.store.get(vaultId, conversationId).messages.at(-1);
    const meta = message?.meta;
    const batch = meta?.actions?.[actionIndex];
    if (
      message?.id !== messageId ||
      meta?.mode !== 'agent' ||
      batch?.kind !== 'batch' ||
      message.status !== 'done'
    ) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '这份文件清单已失效。');
    }
    const prior = meta.batches?.find((item) => item.index === actionIndex)?.receipt;
    this.busy.set(conversationId, vaultId);
    try {
      return await apply(batch, prior, (receipt) =>
        this.store.saveAssistantMeta(vaultId, conversationId, messageId, {
          ...meta,
          batches: [
            ...(meta.batches ?? []).filter((item) => item.index !== actionIndex),
            { index: actionIndex, receipt },
          ],
        }),
      );
    } finally {
      this.busy.delete(conversationId);
    }
  }

  async run(
    vaultId: string,
    id: string,
    question: string,
    scope: AskScope | null,
    mode: AskOutcome['mode'],
    run: RunAsk,
  ): Promise<AskOutcome & { conversationId: string; messageId: number }> {
    if (!question.trim()) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '请输入问题。');
    }
    this.store.assertExists(vaultId, id);
    this.assertIdle(id);
    if (this.store.getAgentRun(vaultId, id))
      throw new ZzError(ZZ_ERROR_CODES.ZZ_CONVERSATION_BUSY, '请继续已保存的任务，或开启新会话。');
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
      const messageId = this.store.appendTurn(vaultId, id, completedTurn(result, question, scope));
      return { ...result, conversationId: id, messageId };
    } finally {
      this.busy.delete(id);
    }
  }

  async runAgent(
    vaultId: string,
    id: string,
    input: {
      question: string;
      scope: AskScope;
      resume: boolean;
      restart?: boolean;
      binding: string;
    },
    run: (
      question: string,
      options: Pick<AskOptions, 'scope' | 'history' | 'agentRun'>,
    ) => Promise<AskOutcome>,
  ): Promise<AskOutcome & { conversationId: string; messageId: number }> {
    this.assertIdle(id);
    const existing = this.store.getAgentRun(vaultId, id);
    if (input.resume && !existing)
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '找不到可继续的任务。');
    if (!input.resume && existing)
      throw new ZzError(ZZ_ERROR_CODES.ZZ_CONVERSATION_BUSY, '请继续已保存的任务，或开启新会话。');
    if (existing && existing.binding !== input.binding && !input.restart)
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '模型已切换，请用当前模型重新运行任务。');
    const restored =
      existing && input.restart
        ? this.store.startAgentRun(
            vaultId,
            id,
            existing.task.question,
            existing.task.scope,
            input.binding,
            existing.task.id,
          )
        : existing;
    const { task, checkpoint, binding } =
      restored ?? this.store.startAgentRun(vaultId, id, input.question, input.scope, input.binding);
    this.busy.set(id, vaultId);
    try {
      const result = await run(task.question, {
        ...(task.scope ? { scope: task.scope } : {}),
        history: this.store.history(vaultId, id),
        agentRun: {
          binding,
          documents: { conversationId: id, taskId: task.id, store: this.store.documents },
          checkpoint: {
            id: task.id,
            data: checkpoint,
            save: (data) => this.store.saveAgentCheckpoint(task.id, data),
          },
        },
      });
      const messageId = this.store.appendTurn(
        vaultId,
        id,
        completedTurn(result, task.question, task.scope),
        task.id,
      );
      return { ...result, conversationId: id, messageId };
    } finally {
      this.busy.delete(id);
    }
  }
}
