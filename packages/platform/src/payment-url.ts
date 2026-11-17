/**
 * 支付跳转地址校验（PLT-02，从 pasteguana `payment-url.js` 移植）。
 *
 * 这是**最容易被忽视的安全边界**：支付地址是服务端返回的，如果服务端被攻破
 * （或中间人篡改），攻击者可以返回一个 `https://checkout.waffo.ai.evil.com`
 * 或者带账号信息的地址，用户点「购买」就跳到了钓鱼页。
 *
 * 所以这里做**域名白名单**而不是「以 waffo.ai 结尾」这类匹配——
 * `evil.com/?x=waffo.ai` 与 `waffo.ai.evil.com` 都会骗过后者。
 */

/** 允许的收银台域名（精确匹配，不支持子域泛化）。 */
const ALLOWED_HOSTS = new Set(['checkout.waffo.ai', 'pancake.waffo.ai']);

/** 地址不合法时抛这个。 */
export class PaymentUrlError extends Error {
  constructor(message = '支付地址未通过验证，请稍后重试或联系客服。') {
    super(message);
    this.name = 'PaymentUrlError';
  }
}

/**
 * 校验并返回支付地址。
 *
 * 拒绝的情况（每条对应一种攻击）：
 * - 非 https：明文会被中间人改；
 * - 带账号密码：`https://waffo.ai@evil.com` 看起来像 waffo；
 * - 带端口：`waffo.ai:8443` 是另一台机器；
 * - 域名不在白名单。
 */
export function paymentUrl(value: string | URL): URL {
  let url: URL;
  try {
    url = new URL(typeof value === 'string' ? value.trim() : value);
  } catch {
    throw new PaymentUrlError();
  }

  if (url.protocol !== 'https:') throw new PaymentUrlError();
  if (url.username !== '' || url.password !== '') throw new PaymentUrlError();
  if (url.port !== '') throw new PaymentUrlError();
  if (!ALLOWED_HOSTS.has(url.hostname)) throw new PaymentUrlError();

  return url;
}

/** 是否是合法支付地址（不抛错的版本，界面用）。 */
export function isPaymentUrl(value: string): boolean {
  try {
    paymentUrl(value);
    return true;
  } catch {
    return false;
  }
}
