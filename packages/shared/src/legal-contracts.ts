/**
 * 法务页面的 IPC 契约（REL-03）。
 *
 * 只读：renderer 拿链接，用 `app.openExternal` 打开（已有通道，只允许 http/https）。
 * 链接来自主进程读的发布配置——renderer 不能自己拼 URL。
 */

import { z } from 'zod';

const LinksSchema = z
  .object({
    home: z.string(),
    privacy: z.string(),
    terms: z.string(),
    refund: z.string(),
  })
  .strict();

/** REL-03 通道。 */
export const LEGAL_CONTRACTS = {
  'legal.links': {
    channel: 'legal.links',
    input: z.object({}).strict(),
    output: LinksSchema,
  },
} as const;
