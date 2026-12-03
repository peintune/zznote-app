import { z } from 'zod';

import { RelPath } from './vault-contracts';

export const ASSISTANT_ACCELERATOR = 'CommandOrControl+Shift+J';
export const ASSISTANT_NAVIGATION_CHANNEL = 'assistant.navigate';

export const AssistantNavigationSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('settings') }).strict(),
  z.object({ action: z.literal('open-vault') }).strict(),
  z
    .object({
      action: z.literal('open-file'),
      vaultId: z.string().uuid(),
      relPath: RelPath.min(1),
      line: z.number().int().nonnegative().optional(),
    })
    .strict(),
]);

export type AssistantNavigation = z.infer<typeof AssistantNavigationSchema>;

export const ASSISTANT_WINDOW_CONTRACTS = {
  'assistant.window': {
    channel: 'assistant.window',
    input: z.union([
      z.object({ action: z.literal('show') }).strict(),
      z.object({ action: z.literal('hide') }).strict(),
      AssistantNavigationSchema,
    ]),
    output: z.object({ done: z.literal(true) }).strict(),
  },
} as const;
