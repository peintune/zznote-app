/**
 * 流式协议的两块细节（AI-01）。
 *
 * 从 `provider.ts` 拆出来：那边是「发请求、管超时、读流」的流程，
 * 这里是「流里的数据长什么样」。两者混在一起会让 `provider.ts` 超行数上限，
 * 而这两块恰好也是最容易被新厂商字段变化影响的部分，独立后改动面更清晰。
 */

import type { RawToolCallDelta, ToolCall } from './types';

/**
 * 合并一次工具调用的增量片段。
 *
 * 流式返回里 `id` / `name` 只在第一片给，`arguments` 被切成多段——
 * 必须按 `index` 归位并**拼接** arguments，否则拿到的是半截 JSON。
 */

export function mergeToolCalls(target: ToolCall[], deltas: RawToolCallDelta[]): void {
  for (const delta of deltas) {
    const index = delta.index ?? 0;
    const existing = target[index];
    if (!existing) {
      target[index] = {
        id: delta.id ?? `call_${index}`,
        type: 'function',
        function: { name: delta.function?.name ?? '', arguments: delta.function?.arguments ?? '' },
      };
      continue;
    }
    if (delta.id) existing.id = delta.id;
    if (delta.function?.name) existing.function.name = delta.function.name;
    if (delta.function?.arguments) existing.function.arguments += delta.function.arguments;
  }
}

export const OUTPUT_LIMIT_MESSAGE = '模型达到输出上限，结果尚未完整。';

export function finishMessage(finish: string | null): string {
  if (finish === 'length') return OUTPUT_LIMIT_MESSAGE;
  if (finish === 'content_filter') return '服务过滤了部分内容，结果尚未完整。';
  return '服务未确认正常完成，部分结果已保留。';
}
