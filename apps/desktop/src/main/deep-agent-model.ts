import { setTimeout as waitForRetry } from 'node:timers/promises';
import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BindToolsInput,
} from '@langchain/core/language_models/chat_models';
import {
  AIMessage,
  isAIMessage,
  isToolMessage,
  type BaseMessage,
  type ToolCall as GraphToolCall,
} from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import type { ChatMessage, GenerateResult, ToolCall, ToolDefinition } from '@zznote/ai';
import { visibleModelText, ZzError, type AgentFormat } from '@zznote/shared';

type CallOptions = BaseChatModelCallOptions & { tools?: ToolDefinition[] };
export interface ClosingDocument {
  title: string;
  formats: AgentFormat[];
}
export type AgentGenerate = (
  messages: ChatMessage[],
  tools: ToolDefinition[],
  hostedRetry?: number,
) => Promise<GenerateResult>;

class ModelToolError extends Error {}

export function isToolResponseError(error: unknown): boolean {
  const message =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? error.message
        : undefined;
  return (
    typeof message === 'string' &&
    (message === '只可调用这次请求列出的工具。' ||
      message === '模型返回了不可用的工具调用。' ||
      message === '模型没有生成可用的正文。' ||
      message.startsWith('上次输出中含工具标记。') ||
      message.startsWith('用户要求的文件还未生成。') ||
      (typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ZZ_AI_TOOL_RESPONSE_INVALID'))
  );
}

function decodeToolCalls(calls: ToolCall[], tools: ToolDefinition[]): GraphToolCall[] {
  if (calls.length > 5 || new Set(calls.map((call) => call.id)).size !== calls.length)
    throw new ModelToolError('请每次只请求一个工具，并使用独立的调用标识。');
  return calls.map((call) => {
    const id = call.id;
    const name = call.function?.name;
    const raw = call.function?.arguments;
    if (!tools.some((definition) => definition.function.name === name))
      throw new ModelToolError('只可调用这次请求列出的工具。');
    if (typeof id !== 'string' || !id || id.length > 200)
      throw new ModelToolError('请返回有效的工具调用标识。');
    if (typeof raw !== 'string' || raw.length > 64_000)
      throw new ModelToolError('请缩短工具参数，并按工具说明返回 JSON 对象。');
    let args: unknown;
    try {
      args = JSON.parse(raw);
    } catch {
      throw new ModelToolError('请按工具说明返回完整的 JSON 参数。');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args))
      throw new ModelToolError('工具参数必须是 JSON 对象。');
    return { id, name, type: 'tool_call', args: args as Record<string, unknown> };
  });
}

function asWireMessage(message: BaseMessage): ChatMessage {
  const content = message.text;
  if (isAIMessage(message)) {
    return {
      role: 'assistant',
      content: visibleModelText(content),
      ...(typeof message.additional_kwargs.zznoteReasoning === 'string'
        ? { reasoning_content: message.additional_kwargs.zznoteReasoning }
        : {}),
      ...(message.tool_calls?.length
        ? {
            tool_calls: message.tool_calls.map((call): ToolCall => {
              if (!call.id) throw new Error('工具调用缺少标识。');
              return {
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.args) },
              };
            }),
          }
        : {}),
    };
  }
  if (isToolMessage(message)) return { role: 'tool', content, tool_call_id: message.tool_call_id };
  if (message.type === 'system') return { role: 'system', content };
  if (message.type === 'human') return { role: 'user', content };
  throw new Error('助手收到不支持的消息类型。');
}

/** Tool IDs and argument objects round-trip through the existing paid/BYOK transport. */
export class DesktopAgentModel extends BaseChatModel<CallOptions> {
  readonly modelName = 'zznote:agent';
  private correction = '';

  constructor(
    private readonly dispatch: AgentGenerate,
    private readonly toolNames: ReadonlySet<string>,
    private readonly reserveCall: () => string | void,
    private readonly shouldFinalize: () => boolean,
    private readonly reserveHostedRetry?: () => boolean,
    private readonly closingDocument?: () => ClosingDocument | undefined,
  ) {
    super({ maxRetries: 0, disableStreaming: true });
  }

  _llmType(): string {
    return 'zznote';
  }

  retryToolProtocol(): void {
    this.correction = '请使用本次提供的结构化工具，按其参数定义继续当前任务。';
  }

  override bindTools(tools: BindToolsInput[], kwargs?: Partial<CallOptions>) {
    return this.withConfig({
      ...kwargs,
      tools: tools
        .map((tool) => convertToOpenAITool(tool))
        .filter((tool) => this.toolNames.has(tool.function.name))
        .map(({ type, function: fn }) => ({
          type,
          function: { name: fn.name, description: fn.description ?? '', parameters: fn.parameters },
        })),
    });
  }

  async _generate(messages: BaseMessage[], options: CallOptions): Promise<ChatResult> {
    const correction = this.correction;
    this.correction = '';
    try {
      return await this.generateTurn(messages, options, correction);
    } catch (error) {
      if (!(error instanceof ModelToolError)) throw error;
      try {
        return await this.generateTurn(messages, options, error.message);
      } catch (retryError) {
        if (!(retryError instanceof ModelToolError)) throw retryError;
        throw new ZzError('ZZ_AI_TOOL_RESPONSE_INVALID', retryError.message);
      }
    }
  }

  private async generateTurn(
    messages: BaseMessage[],
    options: CallOptions,
    correction = '',
    hostedRetry = 0,
  ): Promise<ChatResult> {
    options.signal?.throwIfAborted();
    const finalizing = this.shouldFinalize();
    const delivered = hostedRetry === 0 ? this.reserveCall() : undefined;
    if (delivered) return { generations: [{ text: delivered, message: new AIMessage(delivered) }] };
    const tools = options.tools ?? [];
    const pending = this.closingDocument?.();
    const wire = messages.map(asWireMessage);
    const instructions = [];
    if (pending)
      instructions.push(
        `这项任务还需交付 ${pending.formats.join('、')} 文件。根据用户问题和工具结果自行安排取证、写作和导出。`,
      );
    if (finalizing)
      instructions.push('本轮模型调用预算即将用完。请依据已有证据直接答复或完成所需成品。');
    if (hostedRetry > 0)
      instructions.push('上一轮服务中断。复用已收集证据，优先给出简洁答复或完成所需成品。');
    if (correction) {
      instructions.push(
        `上一条工具请求无法执行。请根据当前任务重新回答。${correction} 如果用户要求文件，先完成所需成品。如果资料不足，说明缺少的资料。`,
      );
    }
    if (instructions.length) {
      const first = wire[0];
      if (first?.role === 'system') first.content += `\n${instructions.join('\n')}`;
      else wire.unshift({ role: 'system', content: instructions.join('\n') });
    }
    let result: GenerateResult;
    try {
      result = await this.dispatch(wire, tools, hostedRetry || undefined);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (
        !(error instanceof ZzError) ||
        error.code !== 'ZZ_AI_HOSTED_INTERRUPTED' ||
        !this.reserveHostedRetry?.()
      ) {
        throw error;
      }
      await waitForRetry(250 * 2 ** hostedRetry, undefined, { signal: options.signal });
      return this.generateTurn(messages, options, correction, hostedRetry + 1);
    }
    options.signal?.throwIfAborted();
    const text = visibleModelText(result.text);
    const calls = result.toolCalls.filter(Boolean);
    if (!calls.length && text !== result.text)
      throw new ModelToolError(
        '上次输出中含工具标记。使用本次列出的结构化工具，正文中请勿输出协议标记。',
      );
    if (result.incomplete) throw new ZzError('ZZ_AI_OUTPUT_LIMIT', '助手的模型响应未完整结束。');
    if (pending && !calls.length)
      throw new ModelToolError(
        `用户要求的文件还未生成。请完成 ${pending.formats.join('、')}，根据工具返回的成品状态继续。`,
      );
    const tool_calls = decodeToolCalls(calls, tools);
    const message = new AIMessage({
      content: text,
      tool_calls,
      ...(result.reasoningContent
        ? { additional_kwargs: { zznoteReasoning: result.reasoningContent } }
        : {}),
    });
    return { generations: [{ text, message }] };
  }
}
