import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { conversationAsks, conversationStore } from './conversation-service';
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
    handleIpc('ai.conversation.get', raw, ({ id }) =>
      conversationStore().get(conversationVaultId(), id),
    ),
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
    handleIpc('ai.conversation.delete', raw, ({ id }) => {
      conversationAsks().delete(conversationVaultId(), id);
      return {};
    }),
  'ai.conversation.clear': (raw: unknown) =>
    handleIpc('ai.conversation.clear', raw, () => ({
      removed: conversationAsks().clear(conversationVaultId()),
    })),
};
