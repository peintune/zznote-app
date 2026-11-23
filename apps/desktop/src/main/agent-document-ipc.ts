import { dialog } from 'electron';
import { writeFileAtomic } from '@zznote/core';
import { ZZ_ERROR_CODES, ZzError, type IpcInput, type IpcOutput } from '@zznote/shared';
import { documentFilename, renderAgentFormat, renderAgentHtml } from './agent-document-export';
import { conversationVaultId } from './conversation-ipc';
import { conversationStore } from './conversation-service';

export async function manageAgentDocument(
  input: IpcInput<'ai.agentDocument'>,
): Promise<IpcOutput<'ai.agentDocument'>> {
  if (input.vaultId !== conversationVaultId())
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '当前打开的笔记库已变更。');
  const store = conversationStore();
  const message = store
    .get(input.vaultId, input.conversationId)
    .messages.find((item) => item.id === input.messageId);
  const action = message?.meta?.actions?.[input.actionIndex];
  if (message?.status !== 'done' || message.meta?.mode !== 'agent' || action?.kind !== 'document') {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '找不到这份成品。');
  }
  const { id } = action;
  const { document, markdown } = store.documents.get(input.conversationId, id);
  if (input.operation === 'status') return { document };
  if (input.operation === 'preview')
    return { document, preview: renderAgentHtml(document.title, markdown) };
  if (!document.formats.some((item) => item.format === input.format))
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '这份成品未请求此格式。');
  if (input.operation === 'retry') {
    await renderAgentFormat(store.documents, input.conversationId, id, input.format);
    return { document: store.documents.get(input.conversationId, id).document };
  }
  const data = store.documents.read(input.conversationId, id, input.format);
  if (!data) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '请先重新生成这一格式。');
  const selected = await dialog.showSaveDialog({
    defaultPath: documentFilename(document.title, input.format),
    filters: [{ name: input.format.toUpperCase(), extensions: [input.format] }],
  });
  if (selected.canceled || !selected.filePath) return { document, saved: false };
  const extension = `.${input.format}`;
  const destination = selected.filePath.toLowerCase().endsWith(extension)
    ? selected.filePath
    : selected.filePath + extension;
  await writeFileAtomic(destination, data, { exclusive: true });
  return { document, saved: true };
}
