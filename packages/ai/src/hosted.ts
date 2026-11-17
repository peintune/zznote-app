/**
 * 托管 AI 路由（AI-02）。
 *
 * ## 概念
 *
 * BYOK（用户自己的 Key）与**托管**（平台代付、按量从余额扣）是两种来源：
 * - BYOK：密钥是用户的 API Key，端点任意；
 * - 托管：鉴权是**平台会话 token**（PLT-03 登录拿到），端点固定为
 *   `https://supabase-proxy.runjam.app/functions/v1/platform/zznote/ai/chat/completions`。
 *
 * ## 设计决策
 *
 * 1. **托管 provider 不进密钥库**。BYOK 的密钥加密存盘；托管的 token 是
 *    会话凭证（30 天过期、可吊销），由 `account-service` 管，本模块只在
 *    **每次调用时**取一次。把 token 当密钥存会在登出后仍被使用。
 * 2. **`PROVIDER_ID = 'hosted'` 是保留 id**。用户不能创建同名 provider
 *    （设置界面应禁止），路由表可以把它当普通 provider 引用。
 * 3. **余额不足的错别重试**。托管路由是计费的，自动重试会重复扣费
 *    （AI-01 的遗留决定：重试与 AI-02 一起设计——这里是答案：不自动重试，
 *    错误直接给用户，余额类错误引导去充值）。
 */

/** 托管 provider 的保留 id。 */
export const HOSTED_PROVIDER_ID = 'hosted' as const;

/** 托管端点（发布时由 `config.release.json` 覆盖）。 */
export const HOSTED_ENDPOINT =
  'https://supabase-proxy.runjam.app/functions/v1/platform/zznote/ai/chat/completions';

/** 托管调用的固定参数（对齐 runjam 的 HostedChat 约束）。 */
export const HOSTED_SERVICE = {
  endpoint: HOSTED_ENDPOINT,
  /** 模型名由平台决定，客户端不显示真实模型（防探测）。 */
  model: 'zznote-hosted',
  stream: true,
  /** 服务端整体请求 110s 上限，客户端留出握手余量。 */
  timeout: 115,
} as const;

/** 余额信息（`/account` 快照的 wallet 部分）。 */
export interface HostedBalance {
  /** 可用微元。 */
  availableMicros: number;
  /** 累计充值微元（展示用）。 */
  rechargedMicros: number;
  /** 累计消耗微元（展示用）。 */
  spentMicros: number;
}

/** 把余额错误归一成用户可理解的话。 */
export function describeHostedError(error: unknown): {
  kind: 'balance' | 'auth' | 'network' | 'other';
  message: string;
} {
  const text = error instanceof Error ? error.message : String(error);
  if (/余额|充值|insufficient/i.test(text)) {
    return { kind: 'balance', message: 'AI 余额不足，请充值后重试。' };
  }
  if (/登录|会话|401|unauthorized/i.test(text)) {
    return { kind: 'auth', message: '请先登录账号再使用内置 AI。' };
  }
  if (/网络|network|timeout|超时/i.test(text)) {
    return { kind: 'network', message: '网络异常，请稍后重试。' };
  }
  return { kind: 'other', message: text.slice(0, 200) };
}

/**
 * 判断一个 provider id 是否是托管路由。
 *
 * 设置界面用它在 provider 列表里区分展示（托管的不给改端点/模型）。
 */
export function isHostedProvider(id: string): boolean {
  return id === HOSTED_PROVIDER_ID;
}
