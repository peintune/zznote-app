import { z } from 'zod';
import { WalletSchema } from './billing-contracts';
const Fields = {
  enabled: z.boolean(),
  pointsPerYuan: z.number().int().positive().max(1_000_000).nullable(),
  dailyPoints: z.number().int().nonnegative().max(1_000_000),
  checkedIn: z.boolean(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  awardedPoints: z.number().int().nonnegative().max(1_000_000),
};
export const CreditsSchema = z.object({ ...Fields, wallet: WalletSchema }).strict();
export const PlatformCreditsSchema = z.object({ ...Fields, wallet: WalletSchema.strip() });
export type CreditsStatus = z.infer<typeof CreditsSchema>;
export const CREDITS_CONTRACTS = {
  'account.credits': {
    channel: 'account.credits',
    input: z.object({}).strict(),
    output: CreditsSchema,
  },
  'account.checkIn': {
    channel: 'account.checkIn',
    input: z.object({}).strict(),
    output: CreditsSchema,
  },
} as const;
