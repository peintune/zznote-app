// 提问的请求编号、流式事件和取消（AI-11）。
import { onScopeDispose, ref } from 'vue';
import type { AgentPlan } from '@zznote/shared';

import {
  applyAskEvent,
  emptyRetrieval,
  type AskProgress,
  type AskStage,
} from '../lib/ask-progress';
import type { AskScopeInput } from '../lib/ask-scope';
import { errorText, UiError, unwrap } from '../lib/ipc';

let counter = 0;

export function useAsk() {
  const asking = ref(false);
  const cancelling = ref(false);
  const error = ref<string | null>(null);
  const streamed = ref('');
  const stage = ref<AskStage | null>(null);
  const retrieval = ref(emptyRetrieval());
  const plan = ref<AgentPlan>([]);

  let current: string | null = null;

  const unsubscribe = window.zz.ai.onAskProgress((event) => {
    if (cancelling.value) return;
    if (event.type === 'plan') {
      if (event.requestId === current) plan.value = event.plan;
      return;
    }
    const before: AskProgress = {
      current,
      streamed: streamed.value,
      stage: stage.value,
      retrieval: retrieval.value,
    };
    const after = applyAskEvent(before, event);
    if (after === before) return;
    streamed.value = after.streamed;
    stage.value = after.stage;
    if (after.retrieval) retrieval.value = after.retrieval;
  });

  function requestCancel(requestId: string): void {
    void unwrap(window.zz.ai.cancelAsk({ requestId })).catch((caught: unknown) => {
      if (current !== requestId) return;
      cancelling.value = false;
      error.value = errorText(caught);
    });
  }

  function reset(): void {
    const requestId = current;
    current = null;
    if (requestId && !cancelling.value) requestCancel(requestId);
    asking.value = false;
    cancelling.value = false;
    error.value = null;
    streamed.value = '';
    stage.value = null;
    retrieval.value = emptyRetrieval();
    plan.value = [];
  }

  onScopeDispose(() => {
    unsubscribe();
    reset();
  });

  async function submit(
    question: string,
    conversationId: string,
    scope?: AskScopeInput,
    continuation?: 'resume' | 'restart',
  ) {
    reset();
    const requestId = `ask-${Date.now().toString(36)}-${++counter}`;
    current = requestId;
    asking.value = true;
    stage.value = 'generate';

    try {
      await unwrap(
        window.zz.ai.ask({
          question,
          requestId,
          conversationId,
          ...(scope ? { scope } : {}),
          agent: true,
          ...(continuation ? { resumeAgent: true } : {}),
          ...(continuation === 'restart' ? { restartAgent: true } : {}),
        }),
      );
    } catch (caught) {
      if (current !== requestId) return;
      if (caught instanceof UiError && caught.code === 'ZZ_AI_CANCELLED') return;
      error.value = errorText(caught);
    } finally {
      if (current === requestId) {
        asking.value = false;
        cancelling.value = false;
        stage.value = null;
        current = null;
      }
    }
  }

  function cancel(): void {
    if (!current || cancelling.value) return;
    // 保持忙碌，直到提问的 IPC 返回且主进程已写好取消状态。
    cancelling.value = true;
    requestCancel(current);
  }

  return { asking, cancelling, error, streamed, stage, retrieval, plan, submit, cancel, reset };
}
