/** PLT-06：只公开钱包展示字段，不返回会话、用户 id 或明细 detail。 */
import { z } from 'zod';

const Money = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const WalletSchema = z
  .object({
    availableMicros: Money,
    reservedMicros: Money.nonnegative(),
    rechargedMicros: Money,
    spentMicros: Money,
  })
  .strict();
export const BillingCatalogSchema = z
  .object({
    mode: z.enum(['prod', 'test']),
    available: z.boolean(),
    offers: z
      .array(
        z
          .object({
            sku: z.literal('ai10'),
            name: z.string().min(1).max(120),
            amountMicros: Money.positive(),
          })
          .strict(),
      )
      .max(1),
  })
  .strict();
export const LedgerSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            kind: z.string().min(1).max(60),
            amountMicros: Money,
            createdAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export type Wallet = z.infer<typeof WalletSchema>;
export type BillingCatalog = z.infer<typeof BillingCatalogSchema>;
export type BillingLedger = z.infer<typeof LedgerSchema>;

export const BILLING_CONTRACTS = {
  'account.catalog': {
    channel: 'account.catalog',
    input: z.object({}).strict(),
    output: BillingCatalogSchema,
  },
  'account.wallet': {
    channel: 'account.wallet',
    input: z.object({}).strict(),
    output: WalletSchema,
  },
  'account.ledger': {
    channel: 'account.ledger',
    input: z.object({}).strict(),
    output: LedgerSchema,
  },
} as const;

/** 共享平台的传输形状（剥离未公开字段）。 */
export const PlatformCatalogSchema = z.object({
  paymentMode: z.enum(['prod', 'test']),
  paymentAvailable: z.boolean(),
  products: z.record(z.string(), z.unknown()),
});
export const PlatformWalletSchema = z.object({ wallet: WalletSchema.strip() });
export const PlatformLedgerSchema = z.object({
  items: z.array(LedgerSchema.shape.items.element.strip()).max(100),
});
