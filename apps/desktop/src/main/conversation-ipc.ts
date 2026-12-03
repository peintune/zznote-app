import { app } from 'electron';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { removeConversationWorkspace } from './agent-workspace';
import { agentBinding } from './ai-service';
import { conversationAsks, conversationStore } from './conversation-service';
import { checkpointReachedCallLimit } from './deep-agent-checkpoint';
import { handleIpc } from './ipc';
import { activeVaultId } from './vault-service';

export function conversationVaultId(): string {
  const id = activeVaultId();
  if (!id) throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '没有打开笔记库');
  return id;
}

export const conversationHandlers = {
  'ai.conversation.list': (raw: unknown) =>
    handleIpc('ai.conversation.list', raw, () => conversationStore().list(conversationVaultId())),
  'ai.conversation.get': (raw: unknown) =>
    handleIpc('ai.conversation.get', raw, async ({ id }) => {
      const vaultId = conversationVaultId();
      const store = conversationStore();
      const detail = store.get(vaultId, id);
      if (!detail.pendingAgent) return detail;
      const task = store.getAgentRun(vaultId, id);
      const [binding, pausedAtCallLimit] = await Promise.all([
        agentBinding().catch(() => undefined),
        task?.checkpoint ? checkpointReachedCallLimit(task.task.id, task.checkpoint) : false,
      ]);
      if (vaultId !== conversationVaultId())
        throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '当前打开的笔记库已变更。');
      return {
        ...detail,
        pendingAgent: {
          ...detail.pendingAgent,
          ...(pausedAtCallLimit ? { pauseReason: 'callLimit' as const } : {}),
        },
        pendingAgentModelChanged: Boolean(binding && task && binding !== task.binding),
      };
    }),
  'ai.conversation.create': (raw: unknown) =>
    handleIpc('ai.conversation.create', raw, () => ({
      id: conversationStore().create(conversationVaultId()),
    })),
  'ai.conversation.rename': (raw: unknown) =>
    handleIpc('ai.conversation.rename', raw, ({ id, title }) => {
      conversationAsks().rename(conversationVaultId(), id, title);
      return {};
    }),
  'ai.conversation.delete': (raw: unknown) =>
    handleIpc('ai.conversation.delete', raw, async ({ id }) => {
      conversationAsks().delete(conversationVaultId(), id);
      await removeConversationWorkspace(app.getPath('userData'), id);
      return {};
    }),
  'ai.conversation.clear': (raw: unknown) =>
    handleIpc('ai.conversation.clear', raw, async () => {
      const vaultId = conversationVaultId();
      const conversations = conversationStore().list(vaultId);
      const removed = conversationAsks().clear(vaultId);
      for (const { id } of conversations)
        await removeConversationWorkspace(app.getPath('userData'), id);
      return { removed };
    }),
};
