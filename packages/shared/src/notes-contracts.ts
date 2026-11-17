/**
 * 模板、每日笔记、收集箱、历史版本的 IPC 契约（ED-06）。
 *
 * 从 `ipc.ts` 抽出来：主契约表已经接近 400 行上限，而这块是完整的一组功能
 * （template / daily / capture / history），独立后主表只剩笔记库与检索通道。
 */

import { z } from 'zod';

/** `ipc.ts` 里的相对路径规则（这里重复声明避免循环依赖）。 */
const RelPath = z.string().max(4096);

/** ED-06 通道。 */
export const NOTES_CONTRACTS = {
  // ED-06：模板、每日笔记、收集箱、历史版本。
  'template.list': {
    channel: 'template.list',
    input: z.object({}).strict(),
    output: z
      .object({
        templates: z.array(z.object({ name: z.string(), relPath: z.string() }).strict()),
      })
      .strict(),
  },
  'template.render': {
    channel: 'template.render',
    input: z
      .object({ relPath: RelPath, title: z.string().max(200), date: z.string().max(40).optional() })
      .strict(),
    output: z
      .object({
        content: z.string(),
        /** 光标偏移（`{{cursor}}` 的位置）；`null` 表示没有占位符。 */
        cursor: z.number().int().nonnegative().nullable(),
      })
      .strict(),
  },
  'daily.open': {
    channel: 'daily.open',
    input: z.object({ date: z.string().max(40).optional() }).strict(),
    output: z.object({ relPath: z.string(), created: z.boolean() }).strict(),
  },
  'capture.append': {
    channel: 'capture.append',
    input: z.object({ text: z.string().min(1).max(100_000) }).strict(),
    output: z.object({ relPath: z.string(), appended: z.literal(true) }).strict(),
  },
  'history.list': {
    channel: 'history.list',
    input: z.object({ relPath: RelPath }).strict(),
    output: z
      .object({
        snapshots: z.array(
          z
            .object({ at: z.number().int().nonnegative(), size: z.number().int().nonnegative() })
            .strict(),
        ),
      })
      .strict(),
  },
  'history.read': {
    channel: 'history.read',
    input: z
      .object({
        relPath: RelPath,
        /** 快照时间戳，与 `history.list` 返回的 `at` 对应。 */
        at: z.number().int().nonnegative(),
      })
      .strict(),
    output: z.object({ content: z.string() }).strict(),
  },
  'history.restore': {
    channel: 'history.restore',
    input: z.object({ relPath: RelPath, at: z.number().int().nonnegative() }).strict(),
    output: z.object({ restored: z.literal(true), content: z.string() }).strict(),
  },
} as const;
