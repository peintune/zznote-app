import { z } from 'zod';

import { AI_CONTRACTS, AskScopeSchema, AskTimingsSchema } from './ai-contracts';

export const ConversationIdSchema = z.uuid();
export const ConversationTitleSchema = z
  .string()
  .trim()
  .min(1)
  .refine((title) => Array.from(title).length <= 80, '会话标题最多 80 个字');

const askResult = AI_CONTRACTS['ai.ask'].output.shape;

export const ConversationMetaSchema = z
  .object({
    mode: askResult.mode,
    degraded: askResult.degraded,
    rewritten: askResult.rewritten,
    timings: AskTimingsSchema.nullable(),
    trace: askResult.trace.optional(),
  })
  .strict();

export const ConversationMessageSchema = z
  .object({
    id: z.number().int().positive(),
    role: z.enum(['user', 'assistant']),
    status: z.enum(['done', 'cancelled', 'failed']),
    content: z.string(),
    scope: AskScopeSchema.nullable(),
    sources: askResult.sources.nullable(),
    meta: ConversationMetaSchema.nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();

export const ConversationDetailSchema = z
  .object({
    id: ConversationIdSchema,
    title: z.string(),
    messages: z.array(ConversationMessageSchema),
  })
  .strict();

export const ConversationSummarySchema = z
  .object({
    id: ConversationIdSchema,
    title: z.string(),
    updatedAt: z.number().int().nonnegative(),
    messageCount: z.number().int().nonnegative(),
  })
  .strict();

export type ConversationMeta = z.infer<typeof ConversationMetaSchema>;
export type ConversationMessage = z.infer<typeof ConversationMessageSchema>;
export type ConversationDetail = z.infer<typeof ConversationDetailSchema>;
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;

const empty = z.object({}).strict();
const byId = z.object({ id: ConversationIdSchema }).strict();

/** 笔记库由主进程确定。renderer 只能提供已有会话的 id。 */
export const CONVERSATION_CONTRACTS = {
  'ai.conversation.list': {
    channel: 'ai.conversation.list',
    input: empty,
    output: z.array(ConversationSummarySchema),
  },
  'ai.conversation.get': {
    channel: 'ai.conversation.get',
    input: byId,
    output: ConversationDetailSchema,
  },
  'ai.conversation.create': {
    channel: 'ai.conversation.create',
    input: empty,
    output: byId,
  },
  'ai.conversation.rename': {
    channel: 'ai.conversation.rename',
    input: byId.extend({ title: ConversationTitleSchema }),
    output: empty,
  },
  'ai.conversation.delete': {
    channel: 'ai.conversation.delete',
    input: byId,
    output: empty,
  },
  'ai.conversation.clear': {
    channel: 'ai.conversation.clear',
    input: empty,
    output: z.object({ removed: z.number().int().nonnegative() }).strict(),
  },
} as const;
