/**
 * AI 调用层（AI-01，从 pasteguana `lib/ai-provider.js` + `ai-errors.js` 移植）。
 *
 * 只做一件事：把「一段对话」发出去、把「流式文字」收回来。
 * 不含任何业务语义（不拼 Prompt、不选模型、不记账），那些在 `tasks.ts` / `presets/`。
 *
 * ## 从旧实现保留的、看起来啰嗦但每一条都有血的教训的约束
 *
 * 1. **三层超时**：总超时（`timeout`）、首字节超时（120s）、停顿超时（60s）。
 *    只设总超时的话，服务端一直不断开也不发内容时，用户要干等到总超时才看到错误。
 * 2. **输出与线上字节双上限**：`MAX_OUTPUT`（64k 字符）与 `MAX_WIRE`（2MB）。
 *    前者防模型话痨，后者防对端返回超大响应把内存打爆。
 * 3. **`finish_reason !== 'stop'` 一律当作不完整**：`length` / `content_filter` /
 *    空值都意味着结果被截断，静默接受会让用户以为拿到了完整答案。
 * 4. **错误响应体绝不原样回传**：错误体可能回显 Key 或原文，只保留白名单里的
 *    code/param 与截断后的 message。
 * 5. **`redirect: 'error'`**：跟随重定向会把 `Authorization` 带去别的主机。
 *
 * ## 本卡新增
 *
 * `tools` / `tool_calls`（函数调用）：问答与整理要用，旧实现没有。
 * 工具调用的返回形状与普通文本不同——它是「一串调用请求」而不是「文字」，
 * 所以返回类型是 `{ text, toolCalls }`，由调用方决定怎么处理。
 */

import { describeError } from './errors';
import { resolveEndpoint } from './endpoint';
import { finishMessage, mergeToolCalls } from './stream-format';
import { thinkingParameters } from './thinking';
import type { ChatMessage, RawToolCallDelta, ToolCall, ToolDefinition } from './types';

/** 输出字符上限（超过即中断并保留部分内容）。 */
export const MAX_OUTPUT = 64_000;
/** 响应字节上限。 */
export const MAX_WIRE = 2 * 1024 * 1024;

/** 一次调用的目标服务。 */
export interface AiService {
  /** 用户填的地址（会经 `resolveEndpoint` 规范化）。 */
  endpoint: string;
  /** 模型名。 */
  model: string;
  /** 是否流式。非流式实现更简单但用户要等整段返回。 */
  stream: boolean;
  /** 总超时（秒）。 */
  timeout: number;
}

/** 调用结果。 */
export interface GenerateResult {
  /** 可见文字（不含 reasoning）。 */
  text: string;
  /** 工具调用请求；没有则为空数组。 */
  toolCalls: ToolCall[];
  /** 是否因不完整而中断（调用方应提示用户「部分结果」）。 */
  incomplete: boolean;
  /** 用量统计（服务端给了才有）。 */
  usage: unknown;
  reasoningContent?: string;
}

/** 调用参数。 */
export interface GenerateOptions {
  service: AiService;
  key?: string;
  /** 单条用户输入（与 `messages` 二选一）。 */
  prompt?: string;
  messages?: ChatMessage[];
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  /** 流式增量回调；参数是**累计到目前的全文**而不是增量。 */
  onText?: (text: string) => void;
  onUsage?: (usage: unknown) => void;
  carryReasoning?: boolean;
  onMetrics?: (metrics: {
    firstContentMs: number | null;
    totalMs: number;
    reasoningCharacters: number;
  }) => void;
  /** 额外请求字段（temperature、max_tokens 等）。 */
  requestOptions?: Record<string, unknown>;
  /** 注入 fetch（测试用）。 */
  fetchImpl?: typeof fetch;
}

/** 结果不完整（截断、格式坏、无内容）。仍可能带有部分文字。 */
export class IncompleteError extends Error {
  constructor(
    message: string,
    readonly partial = '',
  ) {
    super(message);
    this.name = 'IncompleteError';
  }
}

/** 首字节 / 首段可见内容的等待上限（秒）。 */
const FIRST_TOKEN_TIMEOUT = 120;
/** 已有内容后的停顿上限（秒）。 */
const IDLE_TIMEOUT = 60;

/**
 * 发起一次调用。
 *
 * 返回 `GenerateResult` 而不是裸字符串：工具调用、截断标记、用量都是调用方要的。
 */
export async function generate(options: GenerateOptions): Promise<GenerateResult> {
  const {
    service,
    key,
    prompt,
    messages,
    tools,
    signal,
    onText = () => undefined,
    onUsage = () => undefined,
    carryReasoning = false,
    onMetrics = () => undefined,
    requestOptions = {},
    fetchImpl = fetch,
  } = options;

  const controller = new AbortController();
  const startedAt = Date.now();
  let firstContentMs: number | null = null;
  let reasoningCharacters = 0;
  let reasoningContent = '';
  let visible = false;
  let totalBytes = 0;
  let result = '';
  let idle: ReturnType<typeof setTimeout> | undefined;

  const abort = (): void => controller.abort(signal?.reason ?? new Error('任务已取消。'));
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();

  const resetIdle = (): void => {
    clearTimeout(idle);
    if (!service.stream) return;
    idle = setTimeout(
      () =>
        controller.abort(
          new Error(
            visible ? '响应停顿超过 60 秒，请手动重试。' : '等待内容超过 120 秒，请手动重试。',
          ),
        ),
      (visible ? IDLE_TIMEOUT : FIRST_TOKEN_TIMEOUT) * 1000,
    );
  };

  const total = setTimeout(
    () => controller.abort(new Error('生成超过总超时时间，请手动重试。')),
    service.timeout * 1000,
  );

  const append = (text: unknown): void => {
    if (typeof text !== 'string' || text === '') return;
    if (result.length + text.length > MAX_OUTPUT) {
      throw new IncompleteError('结果超过 64,000 个字符，已保留部分内容。', result);
    }
    firstContentMs ??= Date.now() - startedAt;
    result += text;
    visible = true;
    resetIdle();
    onText(result);
  };

  let usage: unknown = null;
  let finish: string | null = null;
  const toolCalls: ToolCall[] = [];

  try {
    resetIdle();
    const response = await fetchImpl(resolveEndpoint(service.endpoint), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({
        model: service.model,
        messages: messages ?? [{ role: 'user', content: prompt ?? '' }],
        stream: service.stream,
        ...thinkingParameters(service.model),
        ...(tools && tools.length > 0 ? { tools } : {}),
        ...requestOptions,
      }),
      signal: controller.signal,
      // 跟随重定向会把 Authorization 带给另一台主机。
      redirect: 'error',
    });

    if (!response.ok) {
      // `describeError` 会脱敏：错误体可能回显 Key 或原文。
      throw new Error(await describeError(response, controller.signal));
    }
    if (!response.body) throw new IncompleteError('服务没有返回内容。');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let done = false;

    const parseEvent = (data: string): void => {
      if (data.trim() === '[DONE]') {
        done = true;
        return;
      }
      let value: {
        error?: unknown;
        usage?: unknown;
        choices?: {
          index?: number;
          delta?: {
            content?: unknown;
            reasoning_content?: unknown;
            tool_calls?: RawToolCallDelta[];
          };
          message?: {
            content?: unknown;
            reasoning_content?: unknown;
            tool_calls?: RawToolCallDelta[];
          };
          finish_reason?: string | null;
        }[];
      };
      try {
        value = JSON.parse(data);
      } catch {
        throw new IncompleteError('服务流数据格式不完整，请手动重试。', result);
      }
      if (value.error) throw new Error('AI 服务返回错误，请检查模型和服务配置。');
      if (value.usage) usage = value.usage;

      const choice = value.choices?.find((item) => item.index === 0) ?? value.choices?.[0];
      if (!choice) return;

      const reasoning = choice.delta?.reasoning_content;
      if (typeof reasoning === 'string') {
        reasoningCharacters += reasoning.length;
        if (carryReasoning) reasoningContent += reasoning;
      }

      append(choice.delta?.content);
      if (choice.delta?.tool_calls) mergeToolCalls(toolCalls, choice.delta.tool_calls);
      if (choice.finish_reason) finish = choice.finish_reason;
    };

    /** 一个 SSE 事件可能有多行 `data:`，拼起来才是完整 JSON。 */
    const parseFrame = (raw: string): void => {
      const data = raw
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data && !done) parseEvent(data);
    };

    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        totalBytes += chunk.value.byteLength;
        if (totalBytes > MAX_WIRE) {
          throw new IncompleteError('服务响应过大，已保留部分内容。', result);
        }
        buffer += decoder.decode(chunk.value, { stream: true });

        if (!service.stream) continue;

        buffer = buffer.replace(/\r\n/g, '\n');
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          parseFrame(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
        }
        if (buffer.length > 256_000) {
          throw new IncompleteError('服务流片段过大。', result);
        }
        if (done) {
          await reader.cancel();
          break;
        }
      }
      buffer += decoder.decode();

      if (service.stream) {
        if (buffer.trim()) parseFrame(buffer);
        if (!done) {
          throw new IncompleteError('连接已结束，但未收到完成确认。部分结果已保留。', result);
        }
      } else {
        let value: {
          error?: unknown;
          usage?: unknown;
          choices?: {
            message?: {
              content?: unknown;
              reasoning_content?: unknown;
              tool_calls?: RawToolCallDelta[];
            };
            finish_reason?: string | null;
          }[];
        };
        try {
          value = JSON.parse(buffer);
        } catch {
          throw new IncompleteError('服务返回的 JSON 不完整。', result);
        }
        if (value.error) throw new Error('AI 服务返回错误，请检查配置。');
        usage = value.usage ?? null;
        const choice = value.choices?.[0];
        const reasoning = choice?.message?.reasoning_content;
        if (typeof reasoning === 'string') {
          reasoningCharacters += reasoning.length;
          if (carryReasoning) reasoningContent = reasoning;
        }
        append(choice?.message?.content);
        if (choice?.message?.tool_calls) {
          mergeToolCalls(
            toolCalls,
            choice.message.tool_calls.map((call, index) => ({ ...call, index })),
          );
        }
        finish = choice?.finish_reason ?? null;
      }

      // 工具调用时 finish_reason 是 `tool_calls` 而不是 `stop`，这是正常完成。
      const normalEnd = finish === 'stop' || (finish === 'tool_calls' && toolCalls.length > 0);
      if (!normalEnd) {
        throw new IncompleteError(finishMessage(finish), result);
      }
      if (!result.trim() && toolCalls.length === 0) {
        throw new IncompleteError('模型没有返回可用文字。', result);
      }

      if (usage) onUsage(usage);
      onMetrics({
        firstContentMs,
        totalMs: Date.now() - startedAt,
        reasoningCharacters,
      });

      return {
        text: result,
        toolCalls,
        incomplete: false,
        usage,
        ...(reasoningContent ? { reasoningContent } : {}),
      };
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    if (controller.signal.aborted) {
      const reason = controller.signal.reason;
      throw reason instanceof Error ? reason : new Error('任务已中断。');
    }
    if (error instanceof TypeError) {
      throw new Error('无法连接 AI 服务，请检查地址、网络及响应模式后重试。', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
    signal?.removeEventListener('abort', abort);
    // 只在「出错需要收尾」时 abort 底层请求。
    //
    // 成功路径上**不能**无条件 `controller.abort()`：请求已经结束，abort 会把
    // signal.reason 塞给一个已经没人等的 promise，产生 unhandled rejection
    // （单测实测到过）。这也是旧实现的隐患——它无条件 abort 了。
    if (!controller.signal.aborted) controller.abort();
  }
}
