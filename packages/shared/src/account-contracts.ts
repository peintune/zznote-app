/**
 * 账号与购买的 IPC 契约（PLT-03）。
 *
 * 只暴露「状态与动作」，**不暴露机器指纹与会话 token**：
 * 指纹是设备唯一标识（泄露可被用于关联用户），token 是账号凭证。
 * 两者都只留在主进程。
 */

import { z } from 'zod';

/** 授权失效原因（与 `@zznote/platform` 的 `LicenseProblem` 对齐）。 */
const Problem = z.enum([
  'malformed',
  'signature',
  'product',
  'kind',
  'version',
  'tier',
  'environment',
  'issuer',
  'machine',
  'order',
  'issuedAt',
]);

/** 对外可见的 Pro 状态。 */
const ProStatusSchema = z
  .object({
    pro: z.boolean(),
    available: z.boolean(),
    error: z.string(),
    signedIn: z.boolean(),
    email: z.string(),
    problem: Problem.nullable(),
  })
  .strict();

/** PLT-03 通道。 */
export const ACCOUNT_CONTRACTS = {
  'account.status': {
    channel: 'account.status',
    input: z.object({}).strict(),
    output: ProStatusSchema,
  },
  'account.requestCode': {
    channel: 'account.requestCode',
    input: z.object({ email: z.string().max(254) }).strict(),
    output: z.object({ sent: z.boolean() }).strict(),
  },
  'account.login': {
    channel: 'account.login',
    input: z.object({ email: z.string().max(254), code: z.string().max(12) }).strict(),
    output: ProStatusSchema,
  },
  'account.logout': {
    channel: 'account.logout',
    input: z.object({}).strict(),
    output: ProStatusSchema,
  },
  'account.refresh': {
    channel: 'account.refresh',
    input: z.object({}).strict(),
    output: ProStatusSchema,
  },
  'account.balance': {
    channel: 'account.balance',
    input: z.object({}).strict(),
    output: z.object({ micros: z.number().int(), currency: z.string() }).strict(),
  },
  /** 旧版激活码兑换（PLT-04）。无需登录（机器绑定）。 */
  'account.redeemLegacy': {
    channel: 'account.redeemLegacy',
    input: z.object({ code: z.string().min(1).max(200) }).strict(),
    output: z.object({ reused: z.boolean(), pro: z.boolean(), error: z.string() }).strict(),
  },
  /** 下单：**返回的地址已由主进程校验过域名**，renderer 直接打开即可。 */
  'account.createOrder': {
    channel: 'account.createOrder',
    input: z.object({ sku: z.string().max(100) }).strict(),
    output: z.object({ checkoutUrl: z.string(), orderId: z.string() }).strict(),
  },
} as const;
