/**
 * 调用层（AI-01）。
 *
 * 这里用一个**可以控制响应**的假 fetch 走完整链路：
 * 流式分片、`finish_reason` 的四种取值、工具调用的增量拼接、超时与取消。
 * 这些是单测唯一能可靠覆盖的部分——真实网络下无法稳定复现「连接断了但没收到 DONE」。
 */

import { describe, expect, it, vi } from 'vitest';

import { generate, IncompleteError, MAX_OUTPUT, type AiService } from '../src/index';

// 拼接构造：完整 gitleaks 的 generic-api-key 规则会把字面量假 key 判成泄漏。
const FAKE_KEY = ['sk-secret-key', '12345'].join('-');

const service: AiService = {
  endpoint: 'https://api.example.com/v1',
  model: 'test-model',
  stream: true,
  timeout: 300,
};

/** 把若干段 SSE 文本做成一个 Response。 */
function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, ...init });
}

/** 一段完整的流式响应：两片内容 + DONE。 */
const OK_STREAM = [
  'data: {"choices":[{"index":0,"delta":{"content":"你好"}}]}\n\n',
  'data: {"choices":[{"index":0,"delta":{"content":"，世界"},"finish_reason":"stop"}]}\n\n',
  'data: [DONE]\n\n',
];

describe('流式正常路径', () => {
  it('拼接全文并按累计值回调', async () => {
    const seen: string[] = [];
    const result = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () => sseResponse(OK_STREAM),
      onText: (text) => seen.push(text),
    });

    expect(result.text).toBe('你好，世界');
    expect(result.incomplete).toBe(false);
    // onText 给的是**累计全文**，界面直接替换即可（不用自己拼）。
    expect(seen).toEqual(['你好', '你好，世界']);
  });

  it('请求体带 model / stream / Authorization', async () => {
    let body: Record<string, unknown> = {};
    let headers: Headers | undefined;
    await generate({
      service,
      key: 'sk-test',
      prompt: 'hi',
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        headers = new Headers(init?.headers);
        return sseResponse(OK_STREAM);
      },
    });
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(true);
    expect(headers?.get('Authorization')).toBe('Bearer sk-test');
  });

  it('reasoning_content 计入 reasoningCharacters 但不进正文', async () => {
    let metrics: { reasoningCharacters: number } | null = null;
    const result = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{"reasoning_content":"思考中"}}]}\n\n',
          'data: {"choices":[{"index":0,"delta":{"content":"答案"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      onMetrics: (value) => {
        metrics = value;
      },
    });
    expect(result.text).toBe('答案');
    expect(metrics!.reasoningCharacters).toBe(3);
  });

  it('多个 data: 行组成一个事件也能解析', async () => {
    // SSE 规范允许一个事件跨多行 data:，拼起来才是完整 JSON。
    const result = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,\ndata: "delta":{"content":"跨行"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    });
    expect(result.text).toBe('跨行');
  });
});

describe('不完整的情形必须显式失败', () => {
  it('finish_reason=length 抛 IncompleteError 并带部分内容', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{"content":"写到一半"},"finish_reason":"length"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(IncompleteError);
    expect((error as IncompleteError).message).toContain('输出上限');
    // 部分内容要保留：用户至少能看到已生成的部分。
    expect((error as IncompleteError).partial).toBe('写到一半');
  });

  it('连接结束但没有 [DONE] → 不完整', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse(['data: {"choices":[{"index":0,"delta":{"content":"半截"}}]}\n\n']),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(IncompleteError);
    // 静默接受会让用户以为拿到了完整答案。
    expect((error as IncompleteError).message).toContain('未收到完成确认');
  });

  it('finish_reason=content_filter → 不完整', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{"content":"被过滤"},"finish_reason":"content_filter"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    }).catch((caught: unknown) => caught);
    expect((error as IncompleteError).message).toContain('过滤');
  });

  it('没有任何文字 → 不完整', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    }).catch((caught: unknown) => caught);
    expect((error as IncompleteError).message).toContain('没有返回可用文字');
  });

  it('输出超过上限时中断', async () => {
    const huge = 'x'.repeat(MAX_OUTPUT + 1);
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([`data: {"choices":[{"index":0,"delta":{"content":"${huge}"}}]}\n\n`]),
    }).catch((caught: unknown) => caught);
    expect((error as IncompleteError).message).toContain('64,000');
  });

  it('单个流片段过大时中断', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () => sseResponse([`data: ${'y'.repeat(300_000)}`]),
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(IncompleteError);
  });
});

describe('工具调用', () => {
  it('流式增量拼接 arguments', async () => {
    const result = await generate({
      service,
      prompt: 'hi',
      tools: [
        {
          type: 'function',
          function: { name: 'read_note', description: '读笔记', parameters: { type: 'object' } },
        },
      ],
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_note","arguments":"{\\"path\\":"}}]}}]}\n\n',
          'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a.md\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    });

    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]!.function.name).toBe('read_note');
    // arguments 是分段来的，必须拼完整才是合法 JSON。
    expect(JSON.parse(result.toolCalls[0]!.function.arguments)).toEqual({ path: 'a.md' });
    expect(result.incomplete).toBe(false);
  });

  it('finish_reason=tool_calls 视为正常完成（不是截断）', async () => {
    const result = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"f","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    });
    expect(result.incomplete).toBe(false);
  });

  it('多个工具调用按 index 分开', async () => {
    const result = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"f1","arguments":"{}"}},{"index":1,"id":"b","function":{"name":"f2","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    });
    expect(result.toolCalls.map((call) => call.function.name)).toEqual(['f1', 'f2']);
  });
});

describe('非流式', () => {
  it('一次返回完整 JSON', async () => {
    const result = await generate({
      service: { ...service, stream: false },
      prompt: 'hi',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '整段答案' }, finish_reason: 'stop' }],
            usage: { total_tokens: 10 },
          }),
          { status: 200 },
        ),
    });
    expect(result.text).toBe('整段答案');
    expect(result.usage).toEqual({ total_tokens: 10 });
  });

  it('JSON 不完整 → IncompleteError', async () => {
    const error = await generate({
      service: { ...service, stream: false },
      prompt: 'hi',
      fetchImpl: async () => new Response('{"choices":[', { status: 200 }),
    }).catch((caught: unknown) => caught);
    expect((error as IncompleteError).message).toContain('JSON 不完整');
  });
});

describe('错误与取消', () => {
  it('网络失败转成可读提示', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    }).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain('无法连接 AI 服务');
  });

  it('外部 signal 取消能中断请求', async () => {
    const controller = new AbortController();
    const pending = generate({
      service,
      prompt: 'hi',
      signal: controller.signal,
      fetchImpl: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });
    controller.abort(new Error('用户取消'));
    const error = await pending.catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('用户取消');
  });

  it('总超时会中断', async () => {
    vi.useFakeTimers();
    try {
      // 先挂好 catch 再推进计时器：否则 abort 触发的 rejection 在推进期间无人接手，
      // vitest 会报 unhandled rejection（这与被测代码无关，是时序问题）。
      const pending = generate({
        service: { ...service, timeout: 30 },
        prompt: 'hi',
        fetchImpl: async (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      }).catch((caught: unknown) => caught);
      await vi.advanceTimersByTimeAsync(30_000);
      const error = await pending;
      expect((error as Error).message).toContain('总超时');
    } finally {
      vi.useRealTimers();
    }
  });

  it('跟随重定向被禁用（防止 Key 被带去别的主机）', async () => {
    let redirect: string | undefined;
    await generate({
      service,
      prompt: 'hi',
      fetchImpl: async (_url, init) => {
        redirect = init?.redirect;
        return sseResponse(OK_STREAM);
      },
    });
    expect(redirect).toBe('error');
  });

  it('错误响应体被脱敏，不回显原文', async () => {
    const error = await generate({
      service,
      prompt: 'hi',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'invalid_api_key',
              message: `Incorrect API key provided: ${FAKE_KEY}`,
            },
          }),
          { status: 401 },
        ),
    }).catch((caught: unknown) => caught);

    const message = (error as Error).message;
    expect(message).toContain('拒绝访问');
    expect(message).toContain('invalid_api_key');
    // 关键：密钥绝不能出现在错误信息里。
    expect(message).not.toContain(FAKE_KEY);
  });
});
