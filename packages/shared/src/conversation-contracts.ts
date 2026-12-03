import { z } from 'zod';

import { AI_CONTRACTS, AskScopeSchema, AskTimingsSchema } from './ai-contracts';
import { AgentBatchReceiptSchema } from './agent-contracts';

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
    actions: askResult.actions,
    appliedActions: z.array(z.number().int().min(0).max(3)).max(4).optional(),
    batches: z
      .array(
        z
          .object({ index: z.number().int().min(0).max(3), receipt: AgentBatchReceiptSchema })
          .strict(),
      )
      .max(4)
      .optional(),
    webSources: askResult.webSources,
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

export const PendingAgentRunSchema = z
  .object({
    id: z.uuid(),
    question: z.string().min(1).max(2000),
    scope: AskScopeSchema.nullable(),
    pauseReason: z.enum(['callLimit', 'hostedInterrupted', 'hostedUnavailable']).optional(),
  })
  .strict();

export const ConversationDetailSchema = z
  .object({
    id: ConversationIdSchema,
    title: z.string(),
    messages: z.array(ConversationMessageSchema),
    pendingAgent: PendingAgentRunSchema.optional(),
    pendingAgentModelChanged: z.boolean().optional(),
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
export type PendingAgentRun = z.infer<typeof PendingAgentRunSchema>;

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
