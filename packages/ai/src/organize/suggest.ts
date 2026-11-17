/**
 * AI 整理的三项建议生成（AI-06）。
 *
 * 共同约束（手册 07）：「全部在后台运行，**任何修改都要用户确认**」。
 * 所以这里的函数**只产出建议，不写任何东西**。写盘由调用方在用户勾选后执行。
 *
 * 三个函数各有必须做对的地方：
 * - `suggestTags`：必须**优先复用已有标签**，否则标签体系会越来越碎；
 * - `summarizeNote`：必须**跳过短笔记**，给 500 字笔记生成摘要是纯浪费；
 * - `routeInbox`：`target` 必须校验在给定目录内，模型编一个不存在的目录会让归档失败。
 */

import { NO_EVIDENCE, checkShape, parseJsonOutput } from '../prompt';
import type { ChatMessage } from '../types';

/** 一个建议（带「为什么」）。 */
export interface Suggestion<T> {
  value: T;
  /** 用户可读的理由（不超过一句）。 */
  reason: string;
  /** 来源：`existing` 表示复用了已有标签/目录，`new` 表示新建。 */
  origin: 'existing' | 'new';
}

/** 标签建议的依赖。 */
export interface TagSuggestDeps {
  /** 已有标签（全库）。 */
  existing: string[];
  /** 生成一次调用（注入便于测试）。 */
  generate: (messages: ChatMessage[]) => Promise<string>;
  /** 渲染 Prompt（由调用方用 PromptRegistry 提供）。 */
  buildMessages: (values: Record<string, string>) => ChatMessage[];
  /** 最多返回几个标签。 */
  limit?: number;
}

/** 标签建议的输出 schema。 */
const TAG_SCHEMA = {
  type: 'object',
  required: ['tags'],
  properties: { tags: { type: 'array', items: { type: 'string' } } },
} as const;

/**
 * 标签建议。
 *
 * 关键处理：**把模型给的新标签与已有标签做归一化比对**，命中的归为 `existing`。
 * 模型经常把已有标签换个大小写或加个 `#` 重新输出，直接当新标签会让标签体系重复。
 */
export async function suggestTags(
  input: { title: string; note: string },
  deps: TagSuggestDeps,
): Promise<Suggestion<string>[]> {
  const limit = deps.limit ?? 5;
  const messages = deps.buildMessages({
    existing: deps.existing.length > 0 ? deps.existing.map((tag) => `#${tag}`).join(' ') : '（无）',
    title: input.title,
    note: clip(input.note, 3000),
  });

  const text = await deps.generate(messages);
  const parsed = safeParse(text, TAG_SCHEMA);
  if (!parsed) return [];

  const raw = (parsed as { tags?: unknown }).tags;
  if (!Array.isArray(raw)) return [];

  const existingIndex = new Map(deps.existing.map((tag) => [normalizeTag(tag), tag]));
  const out: Suggestion<string>[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = normalizeTag(item);
    if (tag === '' || seen.has(tag)) continue;
    seen.add(tag);

    const existing = existingIndex.get(tag);
    out.push({
      value: existing ?? tag,
      reason: existing ? '复用已有标签' : '新标签',
      origin: existing ? 'existing' : 'new',
    });
    if (out.length >= limit) break;
  }

  return out;
}

/** 摘要的依赖。 */
export interface SummarizeDeps {
  generate: (messages: ChatMessage[]) => Promise<string>;
  buildMessages: (values: Record<string, string>) => ChatMessage[];
}

/** 短于这个字数的笔记不值得生成摘要（手册 07 写的是「超过 1500 字」）。 */
export const SUMMARY_MIN_CHARS = 1500;

/**
 * 生成摘要。
 *
 * 短笔记直接返回 `null`：前端不该让用户点一个「给 200 字笔记写摘要」的按钮，
 * 这里的门槛与界面提示共用同一个常量。
 */
export async function summarizeNote(
  input: { title: string; note: string },
  deps: SummarizeDeps,
): Promise<string | null> {
  if (countChars(input.note) < SUMMARY_MIN_CHARS) return null;

  const messages = deps.buildMessages({ title: input.title, note: clip(input.note, 12_000) });
  const text = (await deps.generate(messages)).trim();
  if (text === '' || text === NO_EVIDENCE) return null;

  // 模型偶尔会带「摘要：」前缀或把摘要写成列表，做最小清理。
  return text
    .replace(/^摘要[：:]\s*/, '')
    .replace(/^["'「]|["'」]$/g, '')
    .slice(0, 300);
}

/** 收集箱归档的依赖。 */
export interface RouteDeps {
  /** 可用目录（从文件树收集）。 */
  folders: string[];
  /** 已有标签。 */
  tags: string[];
  generate: (messages: ChatMessage[]) => Promise<string>;
  buildMessages: (values: Record<string, string>) => ChatMessage[];
}

/** 一条收集箱条目的归档建议。 */
export interface RouteSuggestion {
  id: string;
  /** 建议目录；空字符串表示「留在收集箱」。 */
  target: string;
  tags: string[];
  reason: string;
}

/** 归档的输出 schema。 */
const ROUTE_SCHEMA = {
  type: 'object',
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'target', 'tags', 'reason'],
        properties: {
          id: { type: 'string' },
          target: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          reason: { type: 'string' },
        },
      },
    },
  },
} as const;

/**
 * 收集箱归档建议。
 *
 * **`target` 必须校验在给定目录内**：模型很爱编一个「工作/项目/2026」这种
 * 看起来合理但实际不存在的目录，直接执行会创建一堆空目录或失败。
 */
export async function routeInbox(
  entries: { id: string; text: string }[],
  deps: RouteDeps,
): Promise<RouteSuggestion[]> {
  if (entries.length === 0) return [];

  const messages = deps.buildMessages({
    folders: deps.folders.length > 0 ? deps.folders.join('\n') : '（无）',
    tags: deps.tags.length > 0 ? deps.tags.map((tag) => `#${tag}`).join(' ') : '（无）',
    entries: entries.map((entry) => `[${entry.id}] ${entry.text}`).join('\n'),
  });

  const text = await deps.generate(messages);
  const parsed = safeParse(text, ROUTE_SCHEMA);
  if (!parsed) return [];

  const raw = (parsed as { items?: unknown }).items;
  if (!Array.isArray(raw)) return [];

  const folderSet = new Set(deps.folders.map((folder) => folder.replace(/\/+$/, '')));
  const known = new Set(entries.map((entry) => entry.id));
  const tagIndex = new Map(deps.tags.map((tag) => [normalizeTag(tag), tag]));

  return raw
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((item) => {
      const id = typeof item.id === 'string' ? item.id : '';
      const target = typeof item.target === 'string' ? item.target.replace(/\/+$/, '') : '';
      const tags = Array.isArray(item.tags)
        ? item.tags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => tagIndex.get(normalizeTag(tag)) ?? normalizeTag(tag))
            .filter((tag) => tag !== '')
        : [];
      return {
        id,
        // 不在目录清单里就退回「留在收集箱」——比失败或乱建目录好。
        target: folderSet.has(target) ? target : '',
        tags,
        reason: typeof item.reason === 'string' ? item.reason.slice(0, 60) : '',
      };
    })
    .filter((item) => known.has(item.id));
}

/** 截断（按字符，不按 UTF-16 单元，避免切坏 emoji）。 */
function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}

/** 按字符数（不是字节、不是 UTF-16 长度）。 */
export function countChars(text: string): number {
  return Array.from(text).length;
}

/** 归一化标签：去掉 `#`、首尾空格、统一小写用于比较。 */
function normalizeTag(tag: string): string {
  return tag.replace(/^#+/, '').trim().toLowerCase();
}

/** 解析 + schema 检查；不合格返回 null（整理类建议宁可少给，不要给错的）。 */
function safeParse(text: string, schema: Record<string, unknown>): unknown {
  try {
    const parsed = parseJsonOutput(text);
    return checkShape(parsed, schema).length === 0 ? parsed : null;
  } catch {
    return null;
  }
}
