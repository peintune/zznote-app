import { effectScope, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiAskEvent } from '@zznote/shared';

import { useConversation } from '../src/renderer/composables/useConversation';

const scopes: ReturnType<typeof effectScope>[] = [];
const ok = <T>(data: T) => ({ ok: true as const, data });

function setup() {
  let emitProgress: (event: AiAskEvent) => void = () => undefined;
  const conversation = {
    create: vi.fn(async () => ok({ id: 'created' })),
    get: vi.fn(async (input: { id: string }) =>
      ok({
        id: input.id,
        title: '笔记检索',
        messages: [
          {
            id: 1,
            role: 'user',
            status: 'done',
            content: '签名证书',
            scope: { file: '之前的笔记.md', includeCode: true },
            sources: null,
            meta: null,
            createdAt: 1,
          },
        ],
      }),
    ),
  };
  const ask = vi
    .fn<(input: { requestId: string }) => Promise<ReturnType<typeof ok<object>>>>()
    .mockResolvedValue(ok({}));
  const cancelAsk = vi.fn(async () => ok({ found: true }));
  vi.stubGlobal('window', {
    zz: {
      ai: {
        conversation,
        ask,
        cancelAsk,
        onAskProgress(callback: (event: AiAskEvent) => void) {
          emitProgress = callback;
          return () => undefined;
        },
      },
    },
  });

  const vaultId = ref<string | null>('vault-a');
  const vaultLoading = ref(false);
  const activePath = ref<string | null>('当前笔记.md');
  const scope = effectScope();
  scopes.push(scope);
  const state = scope.run(() => useConversation({ vaultId, vaultLoading, activePath }))!;
  return { state, vaultId, vaultLoading, activePath, conversation, ask, cancelAsk, emitProgress };
}

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.unstubAllGlobals();
});

describe('问答会话界面', () => {
  it('提问后刷新会话失败时清除无归属轨迹，不挂到旧回答上', async () => {
    const { state, conversation, ask, emitProgress } = setup();
    await state.select('saved');
    state.messages.value.push({
      id: 2,
      role: 'assistant',
      status: 'done',
      content: '以前的回答',
      scope: null,
      sources: [],
      meta: null,
      createdAt: 1,
    });
    conversation.get.mockRejectedValueOnce(new Error('read failed'));
    ask.mockImplementationOnce(async (input) => {
      emitProgress({
        type: 'retrieval',
        requestId: input.requestId,
        phase: 'candidate',
        hop: 0,
        paths: ['新文件.md'],
        total: 1,
      });
      return ok({});
    });
    await state.send('新问题');
    expect(state.messages.value.at(-1)?.content).toBe('以前的回答');
    expect(state.ask.retrieval.value.candidates).toEqual([]);
    expect(state.error.value).toBeTruthy();
  });
  it('恢复上一次的范围选项，无当前笔记时保存实际回退后的范围', async () => {
    const { state, activePath, ask } = setup();
    await state.select('saved');
    expect(state.scopeChoice.value).toBe('file');
    expect(state.includeCode.value).toBe(true);
    activePath.value = null;
    await state.send('还有呢？');
    expect(ask).toHaveBeenCalledWith({
      question: '还有呢？',
      conversationId: 'saved',
      requestId: expect.any(String),
      scope: { includeCode: true },
      agent: true,
    });
  });

  it('侧栏入口开启独立会话，切库立即丢弃旧请求的事件和最终读取', async () => {
    const { state, vaultId, vaultLoading, conversation, ask, cancelAsk, emitProgress } = setup();
    await state.select('saved');
    let settle!: (value: ReturnType<typeof ok<object>>) => void;
    ask.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    const sending = state.startQuestion('另一个问题');
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(conversation.create).toHaveBeenCalledOnce();
    expect(state.activeId.value).toBe('created');
    const requestId = ask.mock.calls[0]![0].requestId;
    emitProgress({ type: 'text', requestId, text: '第一次增量' });
    emitProgress({
      type: 'retrieval',
      requestId,
      phase: 'candidate',
      hop: 0,
      paths: ['旧库.md'],
      total: 1,
    });
    expect(state.ask.streamed.value).toBe('第一次增量');

    vaultLoading.value = true;
    expect(cancelAsk).toHaveBeenCalledWith({ requestId });
    expect(state.activeId.value).toBeNull();
    await state.startQuestion('切库时尝试提交');
    expect(ask).toHaveBeenCalledOnce();
    vaultId.value = 'vault-b';
    vaultLoading.value = false;
    emitProgress({ type: 'text', requestId, text: '上一笔记库的文字' });
    emitProgress({
      type: 'retrieval',
      requestId,
      phase: 'selected',
      hop: 1,
      paths: ['旧库.md'],
      total: 1,
    });
    settle(ok({}));
    await sending;
    expect(state.activeId.value).toBeNull();
    expect(state.messages.value).toEqual([]);
    expect(state.ask.streamed.value).toBe('');
    expect(state.ask.retrieval.value.candidates).toEqual([]);
    expect(conversation.get).toHaveBeenCalledTimes(1);
  });

  it('点击停止后屏蔽迟到增量，等主进程落盘再释放发送按钮', async () => {
    const { state, ask, cancelAsk, emitProgress, conversation } = setup();
    let settle!: (value: ReturnType<typeof ok<object>>) => void;
    ask.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    const sending = state.send('签名证书');
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce());
    const requestId = ask.mock.calls[0]![0].requestId;
    emitProgress({ type: 'text', requestId, text: '部分回答' });
    state.ask.cancel();
    emitProgress({ type: 'text', requestId, text: '迟到回答' });
    emitProgress({
      type: 'retrieval',
      requestId,
      phase: 'candidate',
      hop: 2,
      paths: ['迟到.md'],
      total: 1,
    });
    expect(cancelAsk).toHaveBeenCalledWith({ requestId });
    expect(state.ask.streamed.value).toBe('部分回答');
    expect(state.ask.retrieval.value.candidates).toEqual([]);
    expect(state.busy.value).toBe(true);
    settle(ok({}));
    await sending;
    expect(conversation.get).toHaveBeenCalledWith({ id: 'created' });
    expect(state.busy.value).toBe(false);
  });
});
