/**
 * 法务页面的链接（REL-03）。
 *
 * ## 为什么用配置而不是写死域名
 *
 * 官网域名可能更换（`knownnote.com` 与 runjam_web 承载的产品页两种方案，
 * 手册 10 都说「或者」）。写死在代码里意味着换域名要发版。
 *
 * 配置来源：`config.release.json` 的 `legal` 字段（发布时由 `prepare-release` 注入）。
 * **没配时不显示链接**——显示一个 404 的链接比不显示更糟。
 */

/** 三类法务页面。 */
export type LegalPage = 'privacy' | 'terms' | 'refund';

/** 链接配置。 */
export interface LegalLinks {
  /** 官网首页（可为空）。 */
  home: string;
  privacy: string;
  terms: string;
  refund: string;
}

/** 空配置（未配置时）。 */
export const EMPTY_LEGAL: LegalLinks = { home: '', privacy: '', terms: '', refund: '' };

/**
 * 校验一个法务链接是否可用。
 *
 * 只接受 https（法务页面必须是可信来源，http 的协议页可以被中间人替换）。
 */
export function isUsableLegalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

/**
 * 清洗配置（把不可用的地址置空）。
 *
 * 这样界面只需判断 `!== ''`，不用每处都做 URL 校验。
 */
export function sanitizeLegalLinks(input: Partial<Record<keyof LegalLinks, unknown>>): LegalLinks {
  const pick = (value: unknown): string =>
    typeof value === 'string' && isUsableLegalUrl(value) ? value : '';
  return {
    home: pick(input.home),
    privacy: pick(input.privacy),
    terms: pick(input.terms),
    refund: pick(input.refund),
  };
}

/** 是否有任何可用链接（界面据此决定是否显示「关于」里的法务区）。 */
export function hasAnyLegalLink(links: LegalLinks): boolean {
  return links.privacy !== '' || links.terms !== '' || links.refund !== '';
}

/** 页面标题（界面与日志共用）。 */
export const LEGAL_TITLES: Record<LegalPage, string> = {
  privacy: '隐私政策',
  terms: '用户协议',
  refund: '退款说明',
};
