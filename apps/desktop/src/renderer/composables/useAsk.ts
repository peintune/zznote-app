/**
 * 问笔记的提问状态（AI-11，从 `AskPanel.vue` 抽出）。
 *
 * 面板只管展示，这里管：发起、流式文字、阶段、取消、过期响应。
 *
 * ## 为什么要认 requestId
 *
 * 用户可能在上一次提问还没结束时又问一次（改了问题再回车、侧栏输入框连发）。
 * 主进程推来的文字增量带着编号，这里只认**当前这一次**的：旧请求晚到的增量
 * 与旧请求晚到的最终结果都丢掉。否则两次回答的碎片会拼在一起，且没有任何报错。
 */

import { onBeforeUnmount, ref } from 'vue';

import type { IpcOutput } from '@zznote/shared';

import { applyAskEvent, type AskProgress, type AskStage } from '../lib/ask-progress';
import type { AskScopeInput } from '../lib/ask-scope';
import { errorText, unwrap } from '../lib/ipc';

export type AskResult = IpcOutput<'ai.ask'>;
export type { AskStage };

/** 简单的递增编号：同一个窗口内唯一就够，不需要加密强度。 */
let counter = 0;
function nextRequestId(): string {
  counter += 1;
  return `ask-${Date.now().toString(36)}-${counter}`;
}

export function useAsk() {
  const asking = ref(false);
  const error = ref<string | null>(null);
  const result = ref<AskResult | null>(null);
  /** 流式到达的回答（累计全文）；最终结果回来后由 `result.answer` 取代。 */
  const streamed = ref('');
  const stage = ref<AskStage | null>(null);

  let current: string | null = null;

  const unsubscribe = window.zz.ai.onAskProgress((event) => {
    // 过滤规则在 `applyAskEvent`：只认当前这一次。
    const before: AskProgress = { current, streamed: streamed.value, stage: stage.value };
    const after = applyAskEvent(before, event);
    if (after === before) return;
    streamed.value = after.streamed;
    stage.value = after.stage;
  });
  onBeforeUnmount(() => {
    unsubscribe();
    // 面板关了就别让主进程继续烧 token。
    if (current) void window.zz.ai.cancelAsk({ requestId: current });
  });

  async function submit(
    question: string,
    options: { forceSearch?: boolean; scope?: AskScopeInput | undefined } = {},
  ): Promise<void> {
    const text = question.trim();
    if (text === '') return;

    // 上一次还在跑：先取消它，再发新的。
    if (current) void window.zz.ai.cancelAsk({ requestId: current });

    const requestId = nextRequestId();
    current = requestId;
    asking.value = true;
    error.value = null;
    result.value = null;
    streamed.value = '';
    stage.value = 'retrieve';

    try {
      const data = await unwrap(
        window.zz.ai.ask({
          question: text,
          requestId,
          ...(options.forceSearch ? { forceSearch: true } : {}),
          ...(options.scope ? { scope: options.scope } : {}),
        }),
      );
      if (current !== requestId) return; // 已经被新的一次取代
      result.value = data;
    } catch (caught) {
      if (current !== requestId) return;
      error.value = errorText(caught);
    } finally {
      if (current === requestId) {
        asking.value = false;
        stage.value = null;
        current = null;
      }
    }
  }

  /** 用户点「停止」。 */
  function cancel(): void {
    if (!current) return;
    const requestId = current;
    current = null;
    asking.value = false;
    stage.value = null;
    void window.zz.ai.cancelAsk({ requestId });
  }

  return { asking, error, result, streamed, stage, submit, cancel };
}
