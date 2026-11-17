/**
 * 按模型名控制 thinking 开关（AI-01，从 pasteguana `lib/ai-thinking.js` 移植）。
 *
 * 「thinking」是部分模型（DeepSeek 系、Qwen3 系）的自研字段，**不是 OpenAI 兼容协议的一部分**。
 * 所以这里必须按模型名精确匹配、且只对认识的模型注入：
 * 给其他厂商的端点发一个不认识的字段，轻则被忽略，重则直接 400。
 *
 * 两个场景是反向需求：
 * - `chat`：用户要的是最终答案，thinking 有用；
 * - `judge`（SAG2 判定）：要的是**快且稳定**，thinking 会让延迟翻倍且输出格式更飘。
 *   所以判定用途主动关闭。
 */

/** 需要注入的额外请求字段（原样并入请求体）。 */
export type ThinkingParameters = Record<string, unknown>;

/** 已知支持「关闭 thinking」的模型。 */
const DISABLE_THINKING: { pattern: RegExp; parameters: ThinkingParameters }[] = [
  // DeepSeek 系：`thinking: { type: 'disabled' }`。
  {
    pattern: /^(?:deepseek-flash|deepseek-v4-pro)$/i,
    parameters: { thinking: { type: 'disabled' } },
  },
  // Qwen3 系：`enable_thinking: false`（在 JSON body 里，不是 SDK 的 extra_body）。
  { pattern: /^qwen3\.8-max(?:-|$)/i, parameters: { enable_thinking: false } },
];

/**
 * 返回该模型「关闭 thinking」所需的额外字段；不认识就返回空对象。
 *
 * 注意这是**按模型白名单**而不是黑名单：新模型默认不动，宁可多花点 token，
 * 也不要因为发了个不认识的字段把请求打挂。
 */
export function thinkingParameters(model: string): ThinkingParameters {
  for (const entry of DISABLE_THINKING) {
    if (entry.pattern.test(model)) return { ...entry.parameters };
  }
  return {};
}

/** 记录到展示层的 thinking 状态（用于「本模型已关闭思考」这类提示）。 */
export function thinkingSnapshot(model: string): { thinkingMode?: 'disabled' } {
  const parameters = thinkingParameters(model);
  const disabled =
    parameters.enable_thinking === false ||
    (typeof parameters.thinking === 'object' &&
      parameters.thinking !== null &&
      (parameters.thinking as { type?: unknown }).type === 'disabled');
  return disabled ? { thinkingMode: 'disabled' } : {};
}
