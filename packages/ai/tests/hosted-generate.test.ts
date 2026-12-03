import { describe, expect, it, vi } from 'vitest';
import {
  generateHosted,
  generateHostedAgentTurn,
  HOSTED_INTERRUPTED_MESSAGE,
  HOSTED_UNAVAILABLE_MESSAGE,
} from '../src/hosted-generate';
import { HOSTED_SERVICE } from '../src/hosted';
const wallet = { availableMicros: 999, reservedMicros: 0, rechargedMicros: 1000, spentMicros: 1 };
function setup(body: string) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer private-session');
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(
      String(url).endsWith('/quote') ? JSON.stringify({ maxChargeMicros: 100 }) : body,
    );
  });
  const options = {
    service: HOSTED_SERVICE,
    key: 'private-session',
    messages: [{ role: 'user' as const, content: 'test' }],
    fetchImpl,
  };
  return { calls, options };
}

it('accepts tool-only responses and sends the matching observations over hosted chat', async () => {
  const tools = ['search_notes', 'list_files'].map((name) => ({
    type: 'function' as const,
    function: { name, description: name, parameters: { type: 'object' } },
  }));
  const toolCalls = tools.map(({ function: { name } }, index) => ({
    id: `call_${index}`,
    type: 'function' as const,
    function: { name, arguments: '{}' },
  }));
  const { calls, options } = setup(
    JSON.stringify({
      choices: [
        {
          message: { content: null, tool_calls: toolCalls },
          finish_reason: 'tool_calls',
        },
      ],
    }),
  );
  const turn = await generateHostedAgentTurn({ ...options, tools });
  expect(turn.toolCalls).toEqual(toolCalls);
  expect(calls[0]?.url).toMatch(/\/ai\/chat\/completions$/);
  expect(calls[0]?.body).toMatchObject({ stream: false, tools, request_id: expect.any(String) });

  const messages = [
    ...options.messages,
    { role: 'assistant' as const, content: '', tool_calls: turn.toolCalls },
    ...turn.toolCalls.map((call) => ({
      role: 'tool' as const,
      content: 'result',
      tool_call_id: call.id,
    })),
  ];
  await generateHostedAgentTurn({ ...options, messages, tools });
  expect(calls[1]?.body.messages).toEqual(messages);
});

it.each([
  [400, '内置 AI 生成失败，本次未扣费。', HOSTED_INTERRUPTED_MESSAGE],
  [400, '模型响应未完成，本次未扣费。', HOSTED_INTERRUPTED_MESSAGE],
  [400, '模型诊断 private-session 本次未扣费。', HOSTED_UNAVAILABLE_MESSAGE],
  [503, '内置 AI 生成失败，本次未扣费。', HOSTED_UNAVAILABLE_MESSAGE],
])('recognizes only known non-billed responses (HTTP %s)', async (status, error, expected) => {
  const { options } = setup('');
  const encoded = new TextEncoder().encode(JSON.stringify({ error }));
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoded.slice(0, 12));
      controller.enqueue(encoded.slice(12));
      controller.close();
    },
  });
  options.fetchImpl.mockResolvedValue(new Response(body, { status }));
  await expect(generateHostedAgentTurn(options)).rejects.toThrow(expected);
  expect(options.fetchImpl).toHaveBeenCalledTimes(1);
});
describe('PLT-07 pasteguana hosted protocol', () => {
  it('quotes then streams NDJSON, succeeds only with a settlement receipt', async () => {
    const { calls, options } = setup(
      JSON.stringify({ type: 'delta', text: '回答' }) +
        '\n' +
        JSON.stringify({ type: 'done', chargedMicros: 1, wallet }) +
        '\n',
    );
    const onText = vi.fn();
    expect((await generateHosted({ ...options, onText })).text).toBe('回答');
    expect(onText).toHaveBeenCalledWith('回答');
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['quote', 'generate']);
    expect(calls[1]?.body.maxChargeMicros).toBe(100);
    expect(calls[1]?.body.requestId).toMatch(/^[a-f0-9-]{36}$/i);
  });
  it('does not accept an interrupted stream as a completed charge', async () => {
    const { options } = setup('{"type":"delta","text":"部分"}\n');
    await expect(generateHosted(options)).rejects.toThrow('未完成');
  });
  it('never auto-retries balance failure or leaks arbitrary server error text', async () => {
    const { options } = setup('');
    options.fetchImpl.mockResolvedValue(
      new Response('{"error":"余额不足 private-session 用户正文"}', { status: 400 }),
    );
    await expect(generateHosted(options)).rejects.toThrow('积分不足');
    expect(options.fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('recognizes an insufficient-credit terminal event without leaking its raw message', async () => {
    const { options } = setup('{"type":"error","message":"余额不足 private-session"}\n');
    await expect(generateHosted(options)).rejects.toThrow('积分不足');
  });
  it('stops before network when already cancelled', async () => {
    const { options } = setup('');
    await expect(generateHosted({ ...options, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });
});
