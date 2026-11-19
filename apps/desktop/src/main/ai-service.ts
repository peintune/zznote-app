/**
 * AI 服务的主进程接线（AI-08）。
 *
 * 这层很薄：把 `@zznote/ai` 的 `AiSettings`（配置与密钥）、`AiQueue`（并发控制）
 * 组装起来供 IPC 调用。
 *
 * ## 为什么「没有配置 AI」也必须能用
 *
 * 「问笔记」的价值有一半在**找**：把相关段落找出来按分排序，用户自己读也
 * 能得到答案。如果没配 Key 就直接报错，等于把功能锁在「先花钱配置」后面。
 *
 * 所以分成两档（见 `asker.ts`）：
 * - **纯检索**（永远可用）：`QuickRetriever`，返回命中段落与出处，离线免费；
 * - **AI 回答**（配了 Key）：`DeepRetriever` + `qa_answer`，逐句带引用。
 */

import { ZzError } from '@zznote/shared';
import { accountService } from './account-state';

import {
  AiQueue,
  AiSettings,
  generate,
  generateHosted,
  HOSTED_ENDPOINT,
  type ChatMessage,
  type SafeStorageLike,
} from '@zznote/ai';

let settings: AiSettings | null = null;
let queue: AiQueue | null = null;
let hostedSession = new AbortController();
export function cancelHostedAi(): void {
  hostedSession.abort();
  hostedSession = new AbortController();
}

/** 初始化。在 app ready 之后、注册 IPC 之前调用。 */
export async function initAiService(directory: string, storage: SafeStorageLike): Promise<void> {
  settings = new AiSettings(directory, storage);
  await settings.init();
  // 并发 2 / 排队 8 是 `AiQueue` 的默认值（手册 07）。问笔记是交互式操作，
  // 不该被后台整理任务挤掉，所以用默认优先级 submit。
  queue = new AiQueue(async (options) => {
    if (
      options.service.endpoint === HOSTED_ENDPOINT &&
      'id' in options.service &&
      options.service.id === 'hosted'
    ) {
      if (options.key !== accountService()?.hostedToken())
        throw new Error('登录账号已变化，请重新发送。');
      const sessionSignal = hostedSession.signal;
      try {
        return await generateHosted({
          ...options,
          signal: AbortSignal.any([...(options.signal ? [options.signal] : []), sessionSignal]),
        });
      } catch (error) {
        if (sessionSignal.aborted)
          throw new Error('登录账号已变化，请重新发送。', { cause: error });
        throw error;
      }
    }
    return generate(options);
  });
}

/** 取配置仓库（未初始化时为 null，调用方要判空）。 */
export function aiSettings(): AiSettings | null {
  return settings;
}

/**
 * 是否可以真正生成回答（配了**能生成**的 provider）。
 *
 * 判定服务（`systemone`）只会打分、不会写回答。只配了它时这里必须返回 false，
 * 问笔记才会退回纯检索档；否则会走到「回答」那一步，把请求发给一个不会回答的接口。
 */
export function hasAiProvider(): boolean {
  if (!settings) return false;
  const pub = settings.public();
  return (
    pub.providers.some((provider) => provider.kind === 'chat') ||
    pub.routing.chat === 'hosted' ||
    !!accountService()?.hostedToken()
  );
}

/**
 * 判定用途当前指向的是不是 JEV 判定服务；是就返回连接信息，否则 `null`（走聊天判定）。
 *
 * 取凭据可能抛错（密钥解不开、没填密钥）：不在这里吞掉。让它抛给 `ask()`，
 * 与聊天判定取不到凭据时同一个行为——用户看到明确原因，而不是悄悄换成另一种判定。
 */
export async function systemOneTarget(): Promise<{
  endpoint: string;
  model: string;
  key: string;
  timeout: number;
} | null> {
  if (!settings) return null;
  const { service, key } = await settings.credentials('judge', accountService()?.hostedToken());
  if (service.kind !== 'systemone') return null;
  return { endpoint: service.endpoint, model: service.model, key, timeout: service.timeout };
}

/** 安全存储是否可用（不可用时界面提示「只能本次运行」）。 */
export function isStorageSecure(): boolean {
  return settings?.public().secure ?? false;
}

/** 配置错误（有值时界面提示重新保存）。 */
export function aiSettingsError(): string {
  return settings?.public().error ?? '';
}

/**
 * 按用途生成文本。
 *
 * 抛出的错误是**给用户看的**（`credentials()` 与 `AiQueue` 都已经归一过）；
 * 密钥不会出现在消息里（`errors.ts` 保证）。
 */
export async function generateText(
  messages: ChatMessage[],
  purpose: 'chat' | 'judge' | 'organize' = 'chat',
  options: {
    signal?: AbortSignal;
    requestOptions?: Record<string, unknown>;
    /** 流式增量回调，参数是**累计全文**（`generate` 的约定）。 */
    onText?: (text: string) => void;
  } = {},
): Promise<string> {
  if (!settings || !queue) throw new Error('AI 服务尚未初始化。');
  const { service, key } = await settings.credentials(purpose, accountService()?.hostedToken());
  const { outcome } = queue.submit({
    service,
    key,
    messages,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.requestOptions ? { requestOptions: options.requestOptions } : {}),
    ...(options.onText ? { onText: options.onText } : {}),
  });
  const result = await outcome;
  if (result.status === 'failed') {
    if (service.id === 'hosted' && /积分不足|余额不足/.test(result.error))
      throw new ZzError('ZZ_AI_CREDITS_REQUIRED', 'AI 积分不足，请签到或充值。');
    if (service.id === 'hosted' && /登录/.test(result.error))
      throw new ZzError('ZZ_AI_SIGNIN_REQUIRED', '请先邮箱登录或注册。');
    throw new Error(result.error);
  }
  if (result.status === 'cancelled') throw new Error('已取消。');
  return result.result.text;
}

/** 关闭队列（退出时调用，让进行中的请求 abort）。 */
export function closeAiService(): void {
  cancelHostedAi();
  queue?.close();
  queue = null;
  settings = null;
}
