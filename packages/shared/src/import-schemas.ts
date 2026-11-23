/**
 * 导入 / 导出相关的 zod schema（IMP-01、EXP-01）。
 *
 * 从 `ipc.ts` 抽出来：契约文件已经接近 400 行上限，而这块 schema 结构完整、
 * 与其它渠道没有交叉，独立后既好读也便于 IMP-02~06 加字段时定位。
 */

import { z } from 'zod';

/** 导入计划里的一项（IMP-01）。 */
export const PlanItemSchema = z
  .object({
    source: z.string(),
    targetPath: z.string(),
    kind: z.enum(['note', 'attachment']),
    // IMP-03：`.tnote` 里的图片不是独立文件，靠「源笔记 + 第几张图」定位。
    assetIndex: z.number().int().nonnegative().optional(),
    conflict: z.literal('exists').optional(),
    size: z.number().int().nonnegative(),
  })
  .strict();

/** 导入计划（IMP-01）。 */
export const ImportPlanSchema = z
  .object({
    importerId: z.string(),
    targetDir: z.string(),
    items: z.array(PlanItemSchema),
    warnings: z.array(z.string()),
    stats: z
      .object({
        notes: z.number().int().nonnegative(),
        attachments: z.number().int().nonnegative(),
        bytes: z.number().int().nonnegative(),
        conflicts: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

/** 导出统计（EXP-01）。 */
export const ExportStatsSchema = z
  .object({
    notes: z.number().int().nonnegative(),
    attachments: z.number().int().nonnegative(),
    inlinedImages: z.number().int().nonnegative(),
    rewrittenLinks: z.number().int().nonnegative(),
  })
  .strict();

/** 导出结果（EXP-01）。 */
export const ExportResultSchema = z
  .object({
    fileName: z.string(),
    mime: z.string(),
    bytes: z.number().int().nonnegative(),
    savedPath: z.string().nullable(),
    dataBase64: z.string().nullable(),
    stats: ExportStatsSchema,
    warnings: z.array(z.string()),
  })
  .strict();

/** docx 段落（PV-03）。 */
const DocxParagraphSchema = z
  .object({
    text: z.string(),
    heading: z.number().int().min(0).max(6),
    list: z.boolean(),
  })
  .strict();

/** 文档解析结果（PV-03）。四种文档共用一条通道，按 `kind` 区分载荷。 */
export const DocContentSchema = z
  .object({
    kind: z.enum(['docx', 'xlsx', 'pptx', 'ppt']),
    /** 纯文本，进索引与搜索用。 */
    text: z.string(),
    blocks: z.number().int().nonnegative(),
    warnings: z.array(z.string()),
    /** docx 专用。 */
    paragraphs: z.array(DocxParagraphSchema).optional(),
    /** xlsx 专用。 */
    sheets: z
      .array(z.object({ name: z.string(), rows: z.array(z.array(z.string())) }).strict())
      .optional(),
    /** pptx 专用。 */
    slides: z.array(z.array(z.string())).optional(),
    thumbnail: z.string().max(2_000_000).optional(),
  })
  .strict();
