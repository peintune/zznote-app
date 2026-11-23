/**
 * 调用层的公共类型（AI-01）。
 *
 * 从 `provider.ts` 抽出来：`stream-format.ts` 要用 `ToolCall`，而 `provider.ts`
 * 又要 import `stream-format`——类型留在 provider 里会形成循环依赖。
 *
 * 这些类型是**协议形状**（OpenAI Chat Completions 的子集），不是内部实现，
 * 独立出来也方便将来适配别的协议时对照。
 */

/** 一条消息。`tool` 角色用于回传工具执行结果。 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** `role: 'tool'` 时必填：对应哪一次调用。 */
  tool_call_id?: string;
  /** `role: 'assistant'` 时可以携带本轮请求的工具调用。 */
  tool_calls?: ToolCall[];
  /** Provider-private reasoning to replay within the active tool loop. */
  reasoning_content?: string;
}

/** 工具定义（OpenAI function calling 形状）。 */
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    /** JSON Schema。 */
    parameters: Record<string, unknown>;
  };
}

/** 模型请求的一次工具调用。 */
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** 流式返回里工具调用的**增量片段**：`id`/`name` 只在第一片给，`arguments` 要一段段接。 */
export interface RawToolCallDelta {
  index?: number;
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}
