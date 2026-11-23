import { z } from 'zod';

export const AgentPathSchema = z
  .string()
  .max(1024)
  .refine(
    (value) =>
      value === '' ||
      value
        .split('/')
        .every(
          (part) =>
            part.length > 0 &&
            !part.startsWith('.') &&
            part !== 'node_modules' &&
            !/[\\:\u202a-\u202e\u2066-\u2069]/u.test(part) &&
            Array.from(part).every(
              (char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127,
            ),
        ),
    '使用库内可见的相对路径',
  );

const LegacyMoveSchema = z
  .object({
    kind: z.literal('move'),
    from: AgentPathSchema.min(1),
    to: AgentPathSchema.min(1),
  })
  .strict();
const LegacyReportSchema = z
  .object({
    kind: z.literal('report'),
    path: AgentPathSchema.regex(/\.md$/i),
    content: z.string().trim().min(1).max(100_000),
  })
  .strict();
export const LegacyAgentActionSchema = z.discriminatedUnion('kind', [
  LegacyMoveSchema,
  LegacyReportSchema,
]);
export type LegacyAgentAction = z.infer<typeof LegacyAgentActionSchema>;

const DigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const Path = AgentPathSchema.min(1);
export const AgentBatchEntrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mkdir'), path: Path }).strict(),
  z.object({ kind: z.literal('move'), from: Path, to: Path }).strict(),
]);
export type AgentBatchEntry = z.infer<typeof AgentBatchEntrySchema>;

export const AgentBatchSchema = z
  .object({
    kind: z.literal('batch'),
    steps: z
      .array(
        z.discriminatedUnion('kind', [
          z
            .object({ kind: z.literal('mkdir'), path: Path, parent: DigestSchema.optional() })
            .strict(),
          z
            .object({
              kind: z.literal('move'),
              from: Path,
              to: Path,
              stamp: DigestSchema,
              version: DigestSchema.optional(),
              parent: DigestSchema.optional(),
              directory: z.boolean(),
            })
            .strict(),
        ]),
      )
      .min(1)
      .max(12),
    references: z
      .array(
        z
          .object({
            path: Path,
            before: DigestSchema,
            patches: z
              .array(
                z
                  .object({
                    step: z.number().int().min(0).max(11),
                    changes: z
                      .array(
                        z
                          .object({
                            from: z.string().max(1100),
                            to: z.string().max(1100),
                            line: z.number().int().positive(),
                          })
                          .strict(),
                      )
                      .min(1)
                      .max(30),
                  })
                  .strict(),
              )
              .min(1)
              .max(12),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export type AgentBatch = z.infer<typeof AgentBatchSchema>;

const AgentResultRowSchema = z
  .object({
    status: z.enum(['running', 'done', 'conflict', 'failed', 'skipped']),
    after: DigestSchema.optional(),
    started: z.literal(true).optional(),
    reason: z.string().max(300).optional(),
  })
  .strict();
export const AgentBatchReceiptSchema = z
  .object({
    steps: z.array(AgentResultRowSchema.nullable()).max(12),
    references: z.array(AgentResultRowSchema.nullable()).max(30),
  })
  .strict();
export type AgentBatchReceipt = z.infer<typeof AgentBatchReceiptSchema>;

export const AgentFormatSchema = z.enum(['pdf', 'docx', 'html', 'pptx']);
export type AgentFormat = z.infer<typeof AgentFormatSchema>;
export const AgentDocumentSchema = z
  .object({
    kind: z.literal('document'),
    id: z.uuid(),
    title: z.string().min(1).max(120),
    formats: z
      .array(
        z
          .object({
            format: AgentFormatSchema,
            status: z.enum(['ready', 'failed']),
            bytes: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .min(1)
      .max(AgentFormatSchema.options.length),
  })
  .strict();
export type AgentDocument = z.infer<typeof AgentDocumentSchema>;

export const AgentActionSchema = z.discriminatedUnion('kind', [
  LegacyMoveSchema,
  LegacyReportSchema,
  AgentBatchSchema,
  AgentDocumentSchema,
]);

export const AgentActionKeySchema = z
  .object({
    vaultId: z.string().min(1).max(128),
    conversationId: z.uuid(),
    messageId: z.number().int().positive(),
    actionIndex: z.number().int().min(0).max(3),
  })
  .strict();

export const AgentWebSourceSchema = z
  .object({
    title: z.string().min(1).max(200),
    url: z.url({ protocol: /^https?$/ }).max(2048),
    excerpt: z.string().max(500),
    kind: z.enum(['page', 'weather', 'stock']).optional(),
    publishedAt: z.string().max(48).optional(),
    accessedAt: z.iso.datetime().optional(),
    asOf: z.string().max(80).optional(),
  })
  .strict();

export type AgentAction = z.infer<typeof AgentActionSchema>;
export type AgentWebSource = z.infer<typeof AgentWebSourceSchema>;
export const AgentDataProviderSchema = z.enum(['brave', 'weather', 'stocks']);
export type AgentDataProvider = z.infer<typeof AgentDataProviderSchema>;

export const AgentPlanSchema = z
  .array(
    z
      .object({
        content: z.string().min(1).max(180),
        status: z.enum(['pending', 'in_progress', 'completed']),
      })
      .strict(),
  )
  .max(8);
export type AgentPlan = z.infer<typeof AgentPlanSchema>;
