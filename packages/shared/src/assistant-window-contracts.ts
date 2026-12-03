import { z } from 'zod';

import { isValidAccelerator } from './accelerator';
import { RelPath } from './vault-contracts';

export const ASSISTANT_ACCELERATOR = 'CommandOrControl+Shift+J';
export const ASSISTANT_NAVIGATION_CHANNEL = 'assistant.navigate';
export const ASSISTANT_SHORTCUT_CHANGED_CHANNEL = 'assistant.shortcutChanged';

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

export const AssistantShortcutSchema = z
  .object({ globalShortcut: z.boolean(), accelerator: z.string(), registered: z.boolean() })
  .strict();

export const ASSISTANT_WINDOW_CONTRACTS = {
  'assistant.window': {
    channel: 'assistant.window',
    input: z.union([
      z.object({ action: z.literal('show') }).strict(),
      z.object({ action: z.literal('hide') }).strict(),
      z.object({ action: z.literal('toggle') }).strict(),
      AssistantNavigationSchema,
    ]),
    output: z.object({ done: z.literal(true) }).strict(),
  },
  'assistant.getShortcut': {
    channel: 'assistant.getShortcut',
    input: z.object({}).strict(),
    output: AssistantShortcutSchema,
  },
  'assistant.setShortcut': {
    channel: 'assistant.setShortcut',
    input: z
      .object({
        globalShortcut: z.boolean().optional(),
        accelerator: z.string().max(64).refine(isValidAccelerator).optional(),
      })
      .strict()
      .refine((value) => value.globalShortcut !== undefined || value.accelerator !== undefined),
    output: AssistantShortcutSchema,
  },
} as const;
