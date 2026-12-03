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

import { createHash } from 'node:crypto';
import { visibleModelText, ZzError } from '@zznote/shared';
import { accountService } from './account-state';
import { initAgentWebSettings } from './agent-web-settings';
import { fitHostedAgentContext, HOSTED_AGENT_OUTPUT_TOKENS } from './hosted-agent-context';

import {
  AiQueue,
  AiSettings,
  generate,
  generateHosted,
  generateHostedAgentTurn,
  HOSTED_ENDPOINT,
  HOSTED_INTERRUPTED_MESSAGE,
  HOSTED_UNAVAILABLE_MESSAGE,
  OUTPUT_LIMIT_MESSAGE,
  type ChatMessage,
  type GenerateOptions,
  type GenerateResult,
  type SafeStorageLike,
  type ToolDefinition,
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
  await initAgentWebSettings(directory, storage);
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
        const transport = options.tools === undefined ? generateHosted : generateHostedAgentTurn;
        return await transport({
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

/** 已初始化时默认提供内置回答服务；未登录由问答入口引导登录。 */
export function hasAiProvider(): boolean {
  return settings !== null;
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
  return (await generateResult(messages, purpose, options)).text;
}

async function agentCredentials() {
  if (!settings) throw new Error('AI 服务尚未初始化。');
  const account = accountService();
  const email = account?.current().email.toLowerCase() ?? '';
  const credentials = await settings.credentials('chat', account?.hostedToken());
  const { id, endpoint, model } = credentials.service;
  const identity = [
    id,
    endpoint,
    model,
    id === 'hosted' ? email : '',
    settings.public().routing.judge,
  ];
  return {
    credentials,
    binding: createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
  };
}

export async function agentBinding(): Promise<string> {
  return (await agentCredentials()).binding;
}

export async function createAgentGenerator(
  signal: AbortSignal,
  expectedBinding?: string,
  onText?: (text: string) => void,
) {
  const { credentials, binding } = await agentCredentials();
  if (expectedBinding && expectedBinding !== binding)
    throw new Error('请切回任务原来的账号和模型后继续。');
  const deepseekThinking = /^(?:deepseek-flash|deepseek-v4(?:\.1)?-(?:flash|pro))$/i.test(
    credentials.service.model,
  );
  const hosted = credentials.service.id === 'hosted';
  return (messages: ChatMessage[], tools: ToolDefinition[], hostedRetry = 0) => {
    onText?.('');
    const wire = hosted ? fitHostedAgentContext(messages, tools, hostedRetry) : messages;
    return submitResult({
      ...credentials,
      messages: deepseekThinking
        ? wire.map((message) =>
            message.role === 'assistant'
              ? { ...message, reasoning_content: message.reasoning_content ?? '' }
              : message,
          )
        : wire,
      tools,
      carryReasoning: deepseekThinking,
      signal,
      ...(onText ? { onText: (text: string) => onText(visibleModelText(text, true)) } : {}),
      requestOptions: {
        max_tokens: hosted ? HOSTED_AGENT_OUTPUT_TOKENS : deepseekThinking ? 6144 : 4096,
        ...(deepseekThinking
          ? { thinking: { type: 'enabled' }, reasoning_effort: 'low' }
          : tools.length
            ? { parallel_tool_calls: false }
            : {}),
      },
    });
  };
}

async function generateResult(
  messages: ChatMessage[],
  purpose: 'chat' | 'judge' | 'organize',
  options: Pick<GenerateOptions, 'signal' | 'requestOptions' | 'onText' | 'tools'>,
): Promise<GenerateResult> {
  if (!settings) throw new Error('AI 服务尚未初始化。');
  const { service, key } = await settings.credentials(purpose, accountService()?.hostedToken());
  return submitResult({ service, key, messages, ...options });
}

async function submitResult(
  options: GenerateOptions & { service: GenerateOptions['service'] & { id: string } },
) {
  if (!queue) throw new Error('AI 服务尚未初始化。');
  const { service } = options;
  const { outcome } = queue.submit(options);
  const result = await outcome;
  if (result.status === 'failed') {
    if (service.id === 'hosted' && /积分不足|余额不足/.test(result.error))
      throw new ZzError('ZZ_AI_CREDITS_REQUIRED', 'AI 积分不足，请签到或充值。');
    if (service.id === 'hosted' && /登录/.test(result.error))
      throw new ZzError('ZZ_AI_SIGNIN_REQUIRED', '请先邮箱登录或注册。');
    if (service.id === 'hosted' && result.error === HOSTED_INTERRUPTED_MESSAGE)
      throw new ZzError('ZZ_AI_HOSTED_INTERRUPTED', HOSTED_INTERRUPTED_MESSAGE);
    if (service.id === 'hosted' && result.error === HOSTED_UNAVAILABLE_MESSAGE)
      throw new ZzError('ZZ_AI_HOSTED_UNAVAILABLE', HOSTED_UNAVAILABLE_MESSAGE);
    if (result.error === OUTPUT_LIMIT_MESSAGE)
      throw new ZzError('ZZ_AI_OUTPUT_LIMIT', OUTPUT_LIMIT_MESSAGE);
    throw new ZzError('ZZ_AI_SERVICE_FAILED', result.error);
  }
  if (result.status === 'cancelled') throw new Error('已取消。');
  return result.result;
}

/** 关闭队列（退出时调用，让进行中的请求 abort）。 */
export function closeAiService(): void {
  cancelHostedAi();
  queue?.close();
  queue = null;
  settings = null;
}
