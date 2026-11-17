/**
 * 更新检查的 IPC 契约（REL-02）。
 *
 * 只有两个通道：读状态、手动检查。**没有「安装更新」的通道**——
 * 下载安装包属系统行为（`app.openExternal` 打开浏览器或下载目录），
 * renderer 拿到地址自己决定怎么展示。
 */

import { z } from 'zod';

/** 更新状态。 */
const UpdateStatusSchema = z
  .object({
    /** 是否有新版本。 */
    available: z.boolean(),
    /** 新版本号（无更新时为空串）。 */
    version: z.string(),
    /** 更新说明（Markdown 纯文本）。 */
    notes: z.string(),
    /** 下载地址（已校验 https；没有则为空串）。 */
    url: z.string(),
    /** 上次检查时间（毫秒时间戳）。0 表示还没检查过。 */
    checkedAt: z.number().int(),
    /** 检查失败的原因（静默记录，界面可选展示）。 */
    error: z.string(),
  })
  .strict();

/** REL-02 通道。 */
export const UPDATE_CONTRACTS = {
  'update.status': {
    channel: 'update.status',
    input: z.object({}).strict(),
    output: UpdateStatusSchema,
  },
  'update.check': {
    channel: 'update.check',
    input: z.object({}).strict(),
    output: UpdateStatusSchema,
  },
} as const;
