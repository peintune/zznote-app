/**
 * 遥测的 IPC 契约（PLT-05）。
 *
 * 只有三个通道：读状态、开关、立刻上报。**没有「记录事件」的通道**——
 * 埋点全部在主进程做（那里才知道真实发生了什么），不能让 renderer 任意上报，
 * 否则「不记录正文」这条隐私承诺就没法保证。
 */

import { z } from 'zod';

/** PLT-05 通道。 */
export const TELEMETRY_CONTRACTS = {
  'telemetry.status': {
    channel: 'telemetry.status',
    input: z.object({}).strict(),
    output: z
      .object({
        enabled: z.boolean(),
        queued: z.number().int().nonnegative(),
      })
      .strict(),
  },
  'telemetry.setEnabled': {
    channel: 'telemetry.setEnabled',
    input: z.object({ enabled: z.boolean() }).strict(),
    output: z.object({ enabled: z.boolean(), queued: z.number().int().nonnegative() }).strict(),
  },
  'telemetry.flush': {
    channel: 'telemetry.flush',
    input: z.object({}).strict(),
    // 只回报「还在排队的条数」，不回报发了什么（隐私）。
    output: z.object({ queued: z.number().int().nonnegative() }).strict(),
  },
} as const;
