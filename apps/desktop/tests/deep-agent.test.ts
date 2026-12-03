import { randomUUID } from 'node:crypto';
import { isToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import {
  HOSTED_INTERRUPTED_MESSAGE,
  HOSTED_UNAVAILABLE_MESSAGE,
  OUTPUT_LIMIT_MESSAGE,
  type ChatMessage,
  type GenerateResult,
} from '@zznote/ai';
import { ZzError } from '@zznote/shared';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { AGENT_CALL_LIMIT_MESSAGE, createAgentBudget } from '../src/main/agent-budget';
import { checkpointPauseReason } from '../src/main/deep-agent-checkpoint';
import { invokeDeepAgent } from '../src/main/deep-agent-runtime';

it('preserves all agent turns after exhausting the independent retrieval judge budget', () => {
  const controller = new AbortController();
  const { reserveCall, reserveHostedRetry, reserveJudgeCall, shouldFinalize } = createAgentBudget(
    controller.signal,
  );
  for (let call = 0; call < 4; call++) reserveJudgeCall();
  expect(reserveJudgeCall).toThrow('证据判定额度已用完');
  expect(shouldFinalize()).toBe(false);
  for (let call = 0; call < 19; call++) {
    expect(shouldFinalize()).toBe(false);
    reserveCall();
  }
  expect(shouldFinalize()).toBe(true);
  reserveCall();
  expect(reserveCall).toThrow(AGENT_CALL_LIMIT_MESSAGE);
  for (let retry = 0; retry < 3; retry++) expect(reserveHostedRetry()).toBe(true);
  expect(reserveHostedRetry()).toBe(false);
  controller.abort();
  expect(reserveCall).toThrow(controller.signal.reason);
  expect(reserveJudgeCall).toThrow(controller.signal.reason);
  expect(reserveHostedRetry).toThrow(controller.signal.reason);
});

it('persists successful tools and resumes the same task without repeating them', async () => {
  const id = randomUUID();
  let saved: Uint8Array | null = null;
  const find = vi.fn(() => ['found', { reference: 'note-1' }]);
  const search = tool(find, {
    name: 'find_note',
    description: 'find',
    schema: z.object({ query: z.string() }),
    responseFormat: 'content_and_artifact',
  });
  let interrupted = true;
  const dispatch = vi.fn(async (messages: ChatMessage[]): Promise<GenerateResult> => {
    const previous = messages.at(-1);
    if (previous?.role !== 'tool')
      return {
        text: '',
        incomplete: false,
        usage: null,
        toolCalls: [
          {
            id: 'call_find',
            type: 'function',
            function: { name: 'find_note', arguments: '{"query":"demo"}' },
          },
        ],
      };
    if (interrupted) throw new Error('simulated interruption');
    expect(previous.tool_call_id).toBe('call_find');
    expect(previous.content).toBe('found');
    expect(messages.at(-2)?.tool_calls?.[0]?.id).toBe('call_find');
    return { text: 'done', incomplete: false, usage: null, toolCalls: [] };
  });
  const run = () =>
    invokeDeepAgent({
      system: 'Test assistant',
      messages: [{ role: 'user', content: 'test' }],
      tools: [search],
      dispatch,
      reserveCall: () => undefined,
      signal: new AbortController().signal,
      checkpoint: {
        id,
        data: saved,
        save: (data) => {
          saved = data;
        },
      },
    });
  await expect(run()).rejects.toThrow('simulated interruption');
  expect(saved).toBeInstanceOf(Uint8Array);
  interrupted = false;
  const result = await run();
  expect(result.answer).toBe('done');
  expect(result.messages.find(isToolMessage)?.artifact).toEqual({ reference: 'note-1' });
  expect(find).toHaveBeenCalledOnce();
  expect(dispatch).toHaveBeenCalledTimes(3);
  expect((await run()).answer).toBe('done');
  expect(dispatch).toHaveBeenCalledTimes(3);
});

it('accepts provider batches and sends every result under its original tool call ID', async () => {
  let active = 0;
  let highWaterMark = 0;
  const search = tool(
    async ({ query }) => {
      active += 1;
      highWaterMark = Math.max(highWaterMark, active);
      await new Promise<void>((resolve) => setImmediate(resolve));
      active -= 1;
      return query;
    },
    { name: 'find_note', description: 'find', schema: z.object({ query: z.string() }) },
  );
  const result = await invokeDeepAgent({
    system: 'test',
    messages: [{ role: 'user', content: 'find both' }],
    tools: [search],
    reserveCall: () => undefined,
    signal: new AbortController().signal,
    async dispatch(messages) {
      const observations = messages.filter((message) => message.role === 'tool');
      if (!observations.length)
        return {
          text: '',
          incomplete: false,
          usage: null,
          toolCalls: ['first', 'second'].map((name) => ({
            id: `call_${name}`,
            type: 'function' as const,
            function: { name: 'find_note', arguments: JSON.stringify({ query: name }) },
          })),
        };
      expect(observations.map(({ tool_call_id, content }) => [tool_call_id, content])).toEqual([
        ['call_first', 'first'],
        ['call_second', 'second'],
      ]);
      return { text: 'both found', incomplete: false, usage: null, toolCalls: [] };
    },
  });
  expect(result.answer).toBe('both found');
  expect(highWaterMark).toBe(1);
});

it('corrects an unavailable tool request without rerunning the completed search', async () => {
  const find = vi.fn(() => '本地证据');
  const reserveCall = vi.fn();
  const call = (name: string) => ({
    text: '',
    incomplete: false,
    usage: null,
    toolCalls: [
      { id: 'call_recovery', type: 'function' as const, function: { name, arguments: '{}' } },
    ],
  });
  const dispatch = vi
    .fn<Parameters<typeof invokeDeepAgent>[0]['dispatch']>()
    .mockResolvedValueOnce(call('find_note'))
    .mockResolvedValueOnce(call('write_file'))
    .mockImplementationOnce(async (messages, tools) => {
      expect(messages[0]?.content).toContain('只可调用这次请求列出的工具');
      expect(messages.at(-1)).toMatchObject({ role: 'tool', content: '本地证据' });
      expect(tools.map((tool) => tool.function.name)).not.toContain('write_file');
      return { text: '依据本地证据作答', incomplete: false, usage: null, toolCalls: [] };
    });
  const result = await invokeDeepAgent({
    system: '检索助手',
    messages: [{ role: 'user', content: '请总结笔记' }],
    tools: [tool(find, { name: 'find_note', description: 'find', schema: z.object({}) })],
    reserveCall,
    signal: new AbortController().signal,
    dispatch,
  });
  expect(result.answer).toContain('本地证据');
  expect(find).toHaveBeenCalledOnce();
  expect(reserveCall).toHaveBeenCalledTimes(3);
});

it('counts escaped parameters by their decoded document content at the tool boundary', async () => {
  const markdown = '"'.repeat(7000);
  const encoded = JSON.stringify({ markdown });
  expect(encoded.length).toBeGreaterThan(12_000);
  const render = vi.fn<(input: { markdown: string }) => string>().mockReturnValue('已生成预览');
  const dispatch = vi
    .fn<Parameters<typeof invokeDeepAgent>[0]['dispatch']>()
    .mockResolvedValueOnce({
      text: '',
      incomplete: false,
      usage: null,
      toolCalls: [
        {
          id: 'call_render',
          type: 'function',
          function: { name: 'render_document', arguments: encoded },
        },
      ],
    })
    .mockResolvedValueOnce({ text: '完成', incomplete: false, usage: null, toolCalls: [] });
  await invokeDeepAgent({
    system: '文档助手',
    messages: [{ role: 'user', content: '制作文档' }],
    tools: [
      tool(render, {
        name: 'render_document',
        description: 'render',
        schema: z.object({ markdown: z.string().max(8000) }),
      }),
    ],
    reserveCall: () => undefined,
    signal: new AbortController().signal,
    dispatch,
  });
  expect(render).toHaveBeenCalledOnce();
  expect(render.mock.calls[0]?.[0].markdown.length).toBe(markdown.length);
});

const resumeFailures = [
  [AGENT_CALL_LIMIT_MESSAGE, 'callLimit'],
  [HOSTED_INTERRUPTED_MESSAGE, 'hostedInterrupted'],
  [HOSTED_UNAVAILABLE_MESSAGE, 'hostedUnavailable'],
  [OUTPUT_LIMIT_MESSAGE, undefined],
] as const;

it.each(resumeFailures)(
  'summarizes saved findings and restores the pause reason for %s',
  async (failure, reason) => {
    let saved: Uint8Array | null = null;
    let interrupted = true;
    const id = randomUUID();
    const search = vi.fn(() => '测试证据 [1]');
    const run = () =>
      invokeDeepAgent({
        system: '检索助手',
        messages: [{ role: 'user', content: '总结测试笔记' }],
        tools: [tool(search, { name: 'find_note', description: 'find', schema: z.object({}) })],
        signal: new AbortController().signal,
        reserveCall: () => undefined,
        checkpoint: {
          id,
          data: saved,
          save: (data) => {
            saved = data;
          },
        },
        async dispatch(messages, tools) {
          if (messages.at(-1)?.role !== 'tool') {
            return {
              text: '',
              incomplete: false,
              usage: null,
              toolCalls: [
                {
                  id: 'call_find',
                  type: 'function',
                  function: { name: 'find_note', arguments: '{}' },
                },
              ],
            };
          }
          if (interrupted) throw new Error(failure);
          expect(tools.map((tool) => tool.function.name)).toContain('find_note');
          expect(messages[0]?.content).not.toContain('预算即将用完');
          expect(messages.at(-1)?.content).toBe('测试证据 [1]');
          return {
            text: '根据已找到的笔记给出总结 [1]',
            incomplete: false,
            usage: null,
            toolCalls: [],
          };
        },
      });
    await expect(run()).rejects.toThrow(failure);
    expect(saved).not.toBeNull();
    expect(await checkpointPauseReason(id, saved!)).toBe(reason);
    interrupted = false;
    expect((await run()).answer).toContain('总结 [1]');
    expect(await checkpointPauseReason(id, saved!)).toBeUndefined();
    expect(search).toHaveBeenCalledOnce();
  },
);

it('completes the turn when the hosted service recovers on the retry', async () => {
  const dispatch = vi
    .fn<Parameters<typeof invokeDeepAgent>[0]['dispatch']>()
    .mockRejectedValueOnce(new ZzError('ZZ_AI_HOSTED_INTERRUPTED', HOSTED_INTERRUPTED_MESSAGE))
    .mockResolvedValueOnce({ text: '测试答复', incomplete: false, usage: null, toolCalls: [] });
  const result = await invokeDeepAgent({
    system: '检索助手',
    messages: [{ role: 'user', content: '总结测试笔记' }],
    tools: [],
    signal: new AbortController().signal,
    reserveCall: vi.fn(),
    reserveHostedRetry: () => true,
    shouldFinalize: () => true,
    dispatch,
  });
  expect(result.answer).toBe('测试答复');
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch.mock.calls[1]?.[0].at(-1)?.content).toBe('总结测试笔记');
  expect(dispatch.mock.calls[1]?.[2]).toBe(1);
});

it('keeps hosted interruption retries bounded after the final planned call', async () => {
  const error = new ZzError('ZZ_AI_HOSTED_INTERRUPTED', HOSTED_INTERRUPTED_MESSAGE);
  const dispatch = vi
    .fn<Parameters<typeof invokeDeepAgent>[0]['dispatch']>()
    .mockRejectedValue(error);
  const budget = createAgentBudget(new AbortController().signal);
  for (let call = 0; call < 19; call++) budget.reserveCall();
  await expect(
    invokeDeepAgent({
      system: '检索助手',
      messages: [{ role: 'user', content: '总结测试笔记' }],
      tools: [],
      signal: new AbortController().signal,
      reserveCall: budget.reserveCall,
      reserveHostedRetry: budget.reserveHostedRetry,
      shouldFinalize: budget.shouldFinalize,
      dispatch,
    }),
  ).rejects.toThrow(HOSTED_INTERRUPTED_MESSAGE);
  expect(dispatch.mock.calls.map((call) => call[2])).toEqual([undefined, 1, 2, 3]);
  expect(budget.reserveCall).toThrow(AGENT_CALL_LIMIT_MESSAGE);
});

it('delivers an already-saved artifact when continuing a task paused at the call limit', async () => {
  const id = randomUUID();
  let checkpoint: Uint8Array | null = null;
  const render = vi.fn(() => '已保存');
  const dispatch = vi
    .fn<Parameters<typeof invokeDeepAgent>[0]['dispatch']>()
    .mockResolvedValueOnce({
      text: '',
      incomplete: false,
      usage: null,
      toolCalls: [
        {
          id: 'call_render',
          type: 'function',
          function: { name: 'render_document', arguments: '{}' },
        },
      ],
    });
  let calls = 0;
  const run = (onCallLimit?: () => string | undefined) =>
    invokeDeepAgent({
      system: '文档助手',
      messages: [{ role: 'user', content: '导出 HTML' }],
      tools: [tool(render, { name: 'render_document', description: '导出', schema: z.object({}) })],
      dispatch,
      reserveCall: () => {
        if (calls++ > 0) throw new Error(AGENT_CALL_LIMIT_MESSAGE);
      },
      ...(onCallLimit ? { onCallLimit } : {}),
      signal: new AbortController().signal,
      checkpoint: {
        id,
        data: checkpoint,
        save: (data) => {
          checkpoint = data;
        },
      },
    });
  await expect(run()).rejects.toThrow(AGENT_CALL_LIMIT_MESSAGE);
  expect((await run(() => '成品已可保存')).answer).toBe('成品已可保存');
  expect(calls).toBe(2);
  expect(render).toHaveBeenCalledOnce();
  expect(dispatch).toHaveBeenCalledOnce();
});
