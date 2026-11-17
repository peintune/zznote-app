/**
 * `.tnote` 解析（IMP-03）。
 *
 * 输入是旧版写盘的原始文本，输出是**校验过的** `TnoteDoc`。
 * 校验的价值不在「防崩溃」（JSON.parse 已经会抛），而在**给出可读的失败原因**：
 * 迁移是用户一次性做完就再也不回头的操作，报「第 3 个文件解析失败：不是 JSON」
 * 比抛一个 `Unexpected token` 有用得多。
 */

import type { TnoteNode, TnoteParseResult } from './types';

/** 解析失败时抛的错误（带文件名，方便迁移报告直接展示）。 */
export class TnoteParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TnoteParseError';
  }
}

/**
 * 把一段文本解析成 `.tnote` 文档。
 *
 * 兼容三种外壳：裸 `doc`（旧版本地模式的实际格式）、`{ data: doc }`
 * （旧版云同步接口的返回形状，用户可能手工存过）、`{ doc }`。
 * **不做任何内容修正**——内容层面的兜底在转换器里做，那里才知道怎么降级。
 */
export function parseTnote(raw: string): TnoteParseResult {
  const text = raw.replace(/^\uFEFF/, '');
  if (text.trim() === '') throw new TnoteParseError('文件是空的');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : String(caught);
    throw new TnoteParseError(`不是合法的 JSON（${detail}）`);
  }

  const doc = unwrap(parsed);
  if (!doc) {
    throw new TnoteParseError('不是旧版笔记格式（找不到 type: "doc" 的根节点）');
  }

  const warnings: string[] = [];
  const content = Array.isArray(doc.content) ? doc.content : [];
  if (content.length === 0) warnings.push('文档里没有任何内容块');

  // 只在顶层做浅校验：深层节点在转换时逐个判断，未知类型会变成警告而不是异常。
  const valid = content.filter((node) => typeof node === 'object' && node !== null) as TnoteNode[];
  if (valid.length !== content.length) {
    warnings.push(`有 ${content.length - valid.length} 个内容块不是对象，已忽略`);
  }

  return { doc: { type: 'doc', content: valid }, warnings };
}

/** 从三种外壳里取出根节点。 */
function unwrap(value: unknown): { type: 'doc'; content?: unknown[] } | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;

  if (record.type === 'doc') {
    return { type: 'doc', content: Array.isArray(record.content) ? record.content : undefined };
  }

  // 云同步 / 手工导出的包装。
  for (const key of ['data', 'doc', 'content']) {
    const nested = record[key];
    if (typeof nested === 'object' && nested !== null) {
      const inner = nested as Record<string, unknown>;
      if (inner.type === 'doc' || Array.isArray(inner.content)) {
        return {
          type: 'doc',
          content: Array.isArray(inner.content) ? inner.content : undefined,
        };
      }
    }
  }

  // 最宽松的一层：顶层直接是一串块（有人手工截取过）。
  if (Array.isArray(value)) return { type: 'doc', content: value };

  return null;
}
