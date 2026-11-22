/**
 * ai.* 的 IPC 处理器（AI-08）。
 *
 * 只做转发：编排在 `ask-service.ts`（同一个线程，不开 worker——理由见那里的注释）。
 * 这一层负责把「当前笔记库根目录」给出去，那个信息只有主进程有。
 */

import { AI_ASK_EVENT_CHANNEL, ZZ_ERROR_CODES, ZzError } from '@zznote/shared';
import type { AiAskEvent, IpcInput, IpcOutput } from '@zznote/shared';
import type { IpcMainInvokeEvent } from 'electron';

import { aiSettings, hasAiProvider, isStorageSecure } from './ai-service';
import { ask } from './ask-service';
import { cancelAsk } from './ask-session';
import { handleIpc } from './ipc';
import { activeVaultRoot } from './vault-service';
import { conversationVaultId } from './conversation-ipc';
import {
  conversationAsks,
  conversationStorageRecovered,
  conversationStorageUnavailable,
} from './conversation-service';

/**
 * 问笔记。进度事件推给**发起请求的那个窗口**，不广播：
 * 多窗口时别的窗口不该收到这次提问的回答文字。
 */
export async function aiAsk(
  input: IpcInput<'ai.ask'>,
  sender?: IpcMainInvokeEvent['sender'],
): Promise<IpcOutput<'ai.ask'>> {
  const root = activeVaultRoot();
  if (!root) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '没有打开笔记库');
  }

  const emit = (event: AiAskEvent): void => {
    // 窗口在回答途中被关掉是正常的，不能因此让整次提问抛错。
    if (sender && !sender.isDestroyed()) sender.send(AI_ASK_EVENT_CHANNEL, event);
  };

  const folder = input.scope?.folder?.replace(/\/+$/, '');
  const scope = {
    ...(input.scope?.file ? { file: input.scope.file } : {}),
    ...(folder ? { folder } : {}),
    includeCode: input.scope?.includeCode ?? false,
  };
  const options = {
    forceSearch: input.forceSearch ?? false,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    scope,
    emit,
  };
  if (input.conversationId) {
    return conversationAsks().run(
      conversationVaultId(),
      input.conversationId,
      input.question.trim(),
      scope,
      options.forceSearch || !hasAiProvider() ? 'search' : 'answer',
      (history, onText) =>
        ask(root, input.question, {
          ...options,
          history,
          emit: (event) => {
            if (event.type === 'text') onText(event.text);
            emit(event);
          },
        }),
    );
  }
  const result = await ask(root, input.question, options);
  return { ...result, conversationId: null, messageId: null };
}

export function aiCancelAsk(input: IpcInput<'ai.cancelAsk'>): IpcOutput<'ai.cancelAsk'> {
  return { found: cancelAsk(input.requestId) };
}

export function aiStatus(): IpcOutput<'ai.status'> {
  return {
    configured: hasAiProvider(),
    secure: isStorageSecure(),
    error: aiSettings()?.public().error ?? '',
    conversationStorageRecovered: conversationStorageRecovered(),
    conversationStorageUnavailable: conversationStorageUnavailable(),
  };
}

export const aiHandlers = {
  'ai.ask': (raw: unknown, event?: IpcMainInvokeEvent) =>
    handleIpc('ai.ask', raw, (input) => aiAsk(input, event?.sender)),
  'ai.cancelAsk': (raw: unknown) => handleIpc('ai.cancelAsk', raw, aiCancelAsk),
  'ai.status': (raw: unknown) => handleIpc('ai.status', raw, aiStatus),
};
