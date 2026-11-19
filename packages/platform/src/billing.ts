// ported from pasteguana/lib/account.js @8252ba8
import {
  BillingCatalogSchema,
  PlatformCatalogSchema,
  PlatformWalletSchema,
  PlatformLedgerSchema,
} from '@zznote/shared';

export function parseBillingCatalog(raw: unknown) {
  const result = PlatformCatalogSchema.safeParse(raw);
  if (!result.success) throw new Error('充值方案数据异常，请稍后刷新。');
  const data = result.data;
  const offer = data.products['ai10'];
  const parsedOffer =
    offer === undefined
      ? null
      : BillingCatalogSchema.shape.offers.element.omit({ sku: true }).strip().safeParse(offer);
  if (parsedOffer && !parsedOffer.success) throw new Error('充值方案数据异常，请稍后刷新。');
  return {
    mode: data.paymentMode,
    available: data.paymentAvailable,
    offers: parsedOffer?.success ? [{ sku: 'ai10' as const, ...parsedOffer.data }] : [],
  };
}
export function parseWallet(raw: unknown) {
  const result = PlatformWalletSchema.safeParse(raw);
  if (!result.success) throw new Error('钱包数据异常，请稍后刷新。');
  return result.data.wallet;
}
export function parseLedger(raw: unknown) {
  const result = PlatformLedgerSchema.safeParse(raw);
  if (!result.success) throw new Error('收支明细数据异常，请稍后刷新。');
  return result.data;
}
