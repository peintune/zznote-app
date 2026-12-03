// ported from pasteguana/lib/account.js @8252ba8
import { WalletSchema } from '@zznote/shared';
import { readErrorBody } from './errors';
import { HOSTED_ENDPOINT } from './hosted';
import {
  generate,
  MAX_OUTPUT,
  MAX_WIRE,
  type GenerateOptions,
  type GenerateResult,
} from './provider';

export const HOSTED_UNAVAILABLE_MESSAGE = '内置 AI 暂时不可用，请稍后手动重试。';
export const HOSTED_INTERRUPTED_MESSAGE = '内置 AI 生成中断，本次模型调用未扣费。';
const INTERRUPTIONS_WITHOUT_CHARGE = new Set([
  '内置 AI 生成失败，本次未扣费。',
  '模型响应未完成，本次未扣费。',
  '连接内置 AI 失败，本次未扣费。',
  '内置 AI 暂时不可用，本次未扣费。',
]);

function confirmedInterrupted(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return false;
  }
  return (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof body.error === 'string' &&
    INTERRUPTIONS_WITHOUT_CHARGE.has(body.error)
  );
}

async function checkHostedResponse(
  response: Response,
  agentTurn = false,
  signal?: AbortSignal,
): Promise<Response> {
  if (response.ok) return response;
  // 仅用于识别错误类别，不展示服务端可能回显的内容。
  const text = await readErrorBody(response, signal);
  if (response.status === 401 || response.status === 403)
    throw new Error('登录已过期，请重新邮箱登录。');
  if (/余额|积分|insufficient/i.test(text))
    throw new Error('AI 积分不足，请签到领取免费积分或充值后重试。');
  if (/尚未开放|未配置/i.test(text)) throw new Error('内置 AI 暂未开放，可配置自己的大模型。');
  if (agentTurn && response.status === 400 && confirmedInterrupted(text))
    throw new Error(HOSTED_INTERRUPTED_MESSAGE);
  throw new Error(HOSTED_UNAVAILABLE_MESSAGE);
}

/** 工具调用走平台已有的 Chat Completions 通道，由平台记录实际用量。 */
export async function generateHostedAgentTurn(options: GenerateOptions): Promise<GenerateResult> {
  if (!options.key) throw new Error('请先邮箱登录或注册，再使用内置 AI。');
  const fetcher = options.fetchImpl ?? fetch;
  return generate({
    ...options,
    service: { ...options.service, stream: false },
    requestOptions: { ...options.requestOptions, request_id: crypto.randomUUID() },
    fetchImpl: async (url, init) =>
      checkHostedResponse(await fetcher(url, init), true, init?.signal ?? undefined),
  });
}

/** 同 pasteguana：估价 → UUID 幂等任务 → NDJSON 增量 → 服务端结算收据。 */
export async function generateHosted(options: GenerateOptions): Promise<GenerateResult> {
  const signal = AbortSignal.any([
    ...(options.signal ? [options.signal] : []),
    AbortSignal.timeout(115_000),
  ]);
  signal.throwIfAborted();
  if (!options.key) throw new Error('请先邮箱登录或注册，再使用内置 AI。');
  const base = HOSTED_ENDPOINT.replace(/\/ai\/chat\/completions$/, '');
  const fetcher = options.fetchImpl ?? fetch;
  const messages = options.messages ?? [{ role: 'user', content: options.prompt ?? '' }];
  async function request(path: string, body: unknown) {
    const response = await fetcher(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + options.key },
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
    });
    return checkHostedResponse(response, false, signal);
  }
  const quoteResponse = await request('/ai/quote', { messages });
  const quoteReader = quoteResponse.body?.getReader();
  let quoteText = '',
    quoteBytes = 0;
  try {
    if (!quoteReader) throw new Error('AI 费用预估异常，请重新发送。');
    const quoteDecoder = new TextDecoder('utf-8', { fatal: true });
    for (;;) {
      const part = await quoteReader.read();
      if (part.done) break;
      quoteBytes += part.value.byteLength;
      if (quoteBytes > 16384) throw new Error('AI 费用预估异常，请重新发送。');
      quoteText += quoteDecoder.decode(part.value, { stream: true });
    }
    quoteText += quoteDecoder.decode();
  } finally {
    await quoteReader?.cancel().catch(() => {});
    quoteReader?.releaseLock();
  }
  let quoted: unknown;
  try {
    quoted = JSON.parse(quoteText);
  } catch {
    throw new Error('AI 费用预估异常，请重新发送。');
  }
  const quote =
    typeof quoted === 'object' && quoted !== null && 'maxChargeMicros' in quoted
      ? quoted.maxChargeMicros
      : null;
  if (typeof quote !== 'number' || !Number.isSafeInteger(quote) || quote <= 0)
    throw new Error('AI 费用预估异常，请重新发送。');
  const maxChargeMicros: number = quote;
  const response = await request('/ai/generate', {
    requestId: crypto.randomUUID(),
    messages,
    maxChargeMicros,
  });
  if (!response.body) throw new Error('AI 响应未完成，请刷新积分后重试。');
  const reader = response.body.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '',
    text = '',
    total = 0,
    done = false;
  function parse(line: string) {
    if (!line.trim()) return;
    if (done) throw new Error('AI 结算响应异常。');
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error('AI 响应未完成，请刷新积分后重试。');
    }
    if (!value || typeof value !== 'object' || !('type' in value))
      throw new Error('AI 响应未完成。');
    if (
      value.type === 'error' &&
      'message' in value &&
      typeof value.message === 'string' &&
      /余额|积分|insufficient/i.test(value.message)
    )
      throw new Error('AI 积分不足，请签到领取免费积分或充值后重试。');
    if (value.type === 'delta' && 'text' in value && typeof value.text === 'string') {
      text += value.text;
      if (text.length > MAX_OUTPUT) throw new Error('AI 响应过长，请缩短问题。');
      options.onText?.(text);
      return;
    }
    if (
      value.type === 'done' &&
      'chargedMicros' in value &&
      typeof value.chargedMicros === 'number' &&
      Number.isSafeInteger(value.chargedMicros) &&
      value.chargedMicros > 0 &&
      value.chargedMicros <= maxChargeMicros &&
      'wallet' in value &&
      WalletSchema.strip().safeParse(value.wallet).success
    ) {
      done = true;
      return;
    }
    throw new Error('AI 生成未完成，请刷新积分确认状态后手动重试。');
  }
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_WIRE) throw new Error('AI 响应过长。');
      buffer += decoder.decode(part.value, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) parse(buffer);
    if (!done || !text.trim()) throw new Error('AI 响应未完成，请刷新积分后手动重试。');
    return { text, toolCalls: [], incomplete: false, usage: null };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
