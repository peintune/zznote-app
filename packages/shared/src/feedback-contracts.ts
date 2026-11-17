/**
 * 反馈的 IPC 契约（REL-04）。
 *
 * `requestId` 由 renderer 在**开始填写时**生成并保留：提交失败重试时复用，
 * 服务端按它去重。每次重试都换 id 会让用户点三次生成三条一样的反馈。
 */

import { z } from 'zod';

/** REL-04 通道。 */
export const FEEDBACK_CONTRACTS = {
  'feedback.submit': {
    channel: 'feedback.submit',
    input: z
      .object({
        type: z.enum(['bug', 'feature', 'praise', 'other']),
        content: z.string().min(1).max(10_000),
        requestId: z.string().min(1).max(128),
        email: z.string().max(254).optional(),
        includeDiagnostics: z.boolean().optional(),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), id: z.string(), error: z.string() }).strict(),
  },
} as const;
