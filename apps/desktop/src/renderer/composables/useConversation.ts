// 主进程持有历史。界面只维护当前线程、草稿范围和正在流式显示的一轮。
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';

import type { IpcOutput } from '@zznote/shared';

import { t } from '../i18n/zh-CN';
import { toAskScope, type ScopeKind } from '../lib/ask-scope';
import { errorText, unwrap } from '../lib/ipc';
import { useAsk } from './useAsk';

type Conversation = IpcOutput<'ai.conversation.get'>;
const pauseMessages = {
  callLimit: 'agentResumeCallLimit',
  hostedInterrupted: 'agentHostedInterrupted',
  hostedUnavailable: 'agentHostedUnavailable',
} as const;
export type ConversationMessage = Conversation['messages'][number];
export type ConversationSummary = IpcOutput<'ai.conversation.list'>[number];

interface ConversationContext {
  vaultId: Ref<string | null>;
  vaultLoading: Ref<boolean>;
  activePath: Ref<string | null>;
}

export function useConversation({ vaultId, vaultLoading, activePath }: ConversationContext) {
  const ask = useAsk();
  const activeId = ref<string | null>(null);
  const title = ref('');
  const messages = ref<ConversationMessage[]>([]);
  const history = ref<ConversationSummary[]>([]);
  const scopeChoice = ref<ScopeKind>('vault');
  const includeCode = ref(false);
  const pendingQuestion = ref<string | null>(null);
  const pendingAgent = ref<Conversation['pendingAgent']>(undefined);
  const pendingAgentModelChanged = ref(false);
  const busy = ref(false);
  const error = ref<string | null>(null);
  const pauseNotice = computed(() => {
    const reason = pendingAgent.value?.pauseReason;
    return error.value ?? ask.error.value ?? t(reason ? pauseMessages[reason] : 'agentResumeSaved');
  });

  // 旧库的 IPC 可能比切库晚返回，即使后来又切回同一个库也不能应用旧结果。
  let revision = 0;

  function clearActive(): void {
    activeId.value = null;
    title.value = '';
    messages.value = [];
    scopeChoice.value = 'vault';
    includeCode.value = false;
    pendingQuestion.value = null;
    pendingAgent.value = undefined;
    pendingAgentModelChanged.value = false;
    error.value = null;
    ask.reset();
  }

  function invalidate(): void {
    revision += 1;
    busy.value = false;
    clearActive();
  }

  function resetVaultState(): void {
    invalidate();
    history.value = [];
  }

  watch(vaultId, resetVaultState, { flush: 'sync' });
  watch(
    vaultLoading,
    (loading) => {
      if (loading) resetVaultState();
    },
    { flush: 'sync' },
  );
  onScopeDispose(() => {
    revision += 1;
  });

  async function run(operation: (current: () => boolean) => Promise<void>): Promise<void> {
    if (busy.value || vaultLoading.value || !vaultId.value) return;
    const started = revision;
    const current = () => revision === started;
    busy.value = true;
    error.value = null;
    try {
      await operation(current);
    } catch (caught) {
      if (current()) error.value = errorText(caught);
    } finally {
      if (current()) busy.value = false;
    }
  }

  function applyDetails(details: Conversation): void {
    activeId.value = details.id;
    title.value = details.title;
    messages.value = details.messages;
    pendingAgent.value = details.pendingAgent;
    pendingAgentModelChanged.value = details.pendingAgentModelChanged ?? false;
    const scope =
      details.pendingAgent?.scope ??
      details.messages.findLast((message) => message.role === 'user')?.scope;
    scopeChoice.value = scope?.file ? 'file' : scope?.folder ? 'folder' : 'vault';
    includeCode.value = scope?.includeCode ?? false;
  }

  function refreshHistory() {
    return run(async (current) => {
      const list = await unwrap(window.zz.ai.conversation.list({}));
      if (current()) history.value = list;
    });
  }

  function select(id: string) {
    return run(async (current) => {
      const details = await unwrap(window.zz.ai.conversation.get({ id }));
      if (!current()) return;
      ask.reset();
      applyDetails(details);
    });
  }

  async function refreshPendingModel(): Promise<void> {
    const id = activeId.value;
    const taskId = pendingAgent.value?.id;
    if (!id || !taskId || busy.value) return;
    const started = revision;
    const result = await window.zz.ai.conversation.get({ id }).catch(() => null);
    if (
      result?.ok &&
      revision === started &&
      activeId.value === id &&
      pendingAgent.value?.id === taskId
    ) {
      pendingAgentModelChanged.value = result.data.pendingAgentModelChanged ?? false;
    }
  }

  function newConversation(): void {
    if (busy.value || vaultLoading.value || (messages.value.length === 0 && !pendingAgent.value))
      return;
    clearActive();
  }

  function send(question: string, continuation?: 'resume' | 'restart'): Promise<void> {
    const text = question.trim();
    if (!text) return Promise.resolve();

    return run(async (current) => {
      const scope = toAskScope(scopeChoice.value, activePath.value, includeCode.value);
      pendingQuestion.value = text;
      ask.reset();
      try {
        const newThread = !continuation && Boolean(pendingAgent.value);
        const id =
          (!newThread && activeId.value) || (await unwrap(window.zz.ai.conversation.create({}))).id;
        if (!current()) return;
        if (newThread) {
          messages.value = [];
          title.value = '';
          pendingAgent.value = undefined;
          pendingAgentModelChanged.value = false;
        }
        activeId.value = id;
        await ask.submit(text, id, scope, continuation);
        if (!current()) return;
        let details: Conversation;
        try {
          details = await unwrap(window.zz.ai.conversation.get({ id }));
        } catch (caught) {
          if (current()) ask.reset();
          throw caught;
        }
        if (current()) applyDetails(details);
      } finally {
        if (current()) pendingQuestion.value = null;
      }
    });
  }

  function resumeAgent(): Promise<void> {
    const task = pendingAgent.value;
    if (!task || !activeId.value) return Promise.resolve();
    return send(task.question, pendingAgentModelChanged.value ? 'restart' : 'resume');
  }

  function startQuestion(question: string) {
    if (vaultLoading.value) return Promise.resolve();
    invalidate();
    return send(question);
  }

  function rename(id: string, name: string) {
    return run(async (current) => {
      await unwrap(window.zz.ai.conversation.rename({ id, title: name }));
      if (!current()) return;
      if (activeId.value === id) title.value = name;
      history.value = history.value.map((item) =>
        item.id === id ? { ...item, title: name } : item,
      );
    });
  }

  function remove(id: string) {
    return run(async (current) => {
      await unwrap(window.zz.ai.conversation.delete({ id }));
      if (!current()) return;
      history.value = history.value.filter((item) => item.id !== id);
      if (activeId.value === id) clearActive();
    });
  }

  function clearHistory() {
    return run(async (current) => {
      await unwrap(window.zz.ai.conversation.clear({}));
      if (!current()) return;
      history.value = [];
      clearActive();
    });
  }

  return {
    ask,
    activeId,
    title,
    messages,
    history,
    scopeChoice,
    includeCode,
    pendingQuestion,
    pendingAgent,
    pendingAgentModelChanged,
    pauseNotice,
    busy,
    error,
    refreshHistory,
    select,
    refreshPendingModel,
    newConversation,
    send,
    resumeAgent,
    startQuestion,
    rename,
    remove,
    clearHistory,
  };
}
