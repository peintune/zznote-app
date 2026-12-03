import type { ChatMessage, ToolDefinition } from '@zznote/ai';

// RunJam accepts up to 240,000 bytes for messages and tools. Leave room for protocol fields.
const CONTEXT_BYTES = [160_000, 76_000, 56_000, 44_000];
export const HOSTED_AGENT_OUTPUT_TOKENS = 4_096;

function excerpt(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text);
  if (bytes.length <= maxBytes) return text;
  return `${bytes
    .subarray(0, maxBytes)
    .toString('utf8')
    .replace(/\uFFFD$/, '')}\n（结果节选）`;
}

/** Shrink only the outbound view. The checkpoint still holds the original tool results. */
export function fitHostedAgentContext(
  messages: ChatMessage[],
  tools: ToolDefinition[],
  retry: number,
): ChatMessage[] {
  const limit = CONTEXT_BYTES[retry] ?? CONTEXT_BYTES.at(-1)!;
  const bytes = (wire: ChatMessage[]) =>
    Buffer.byteLength(JSON.stringify({ messages: wire, tools }));
  if (bytes(messages) <= limit) return messages;

  const toolCount = messages.filter((message) => message.role === 'tool').length;
  const resultLimit = Math.floor(limit / Math.max(6, toolCount * 2));
  const wire = messages.map((message) =>
    message.role === 'tool'
      ? { ...message, content: excerpt(message.content, resultLimit) }
      : message,
  );

  // Older tool arguments may themselves carry a large draft. Replace complete exchanges,
  // preserving the question and giving the model a record of tools that already ran.
  for (let index = 0; index < wire.length && bytes(wire) > limit; index += 1) {
    const call = wire[index];
    if (call?.role !== 'assistant' || !call.tool_calls?.length) continue;
    const results = wire.slice(index + 1, index + 1 + call.tool_calls.length);
    if (
      results.length !== call.tool_calls.length ||
      !results.every(
        (result) =>
          result.role === 'tool' && call.tool_calls?.some(({ id }) => id === result.tool_call_id),
      )
    )
      continue;
    const summary = results.map((result) => {
      const tool = call.tool_calls?.find(({ id }) => id === result.tool_call_id);
      return `${tool?.function.name ?? ''}：${excerpt(result.content, 400)}`;
    });
    wire.splice(index, 1 + results.length, {
      role: 'assistant',
      content: `已执行的工具（历史结果节选）：\n${summary.join('\n')}`,
    });
  }
  return wire;
}
