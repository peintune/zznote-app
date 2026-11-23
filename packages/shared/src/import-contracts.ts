/**
 * 导入与导出的 IPC 契约（IMP-01、EXP-01）。
 *
 * 从 `ipc.ts` 抽出来：契约表已接近 400 行上限，而这块是完整的一组功能
 * （scan/run/list、export/run），独立后主表只剩与笔记库相关的通道，更好定位。
 *
 * 注意：这里只放**契约定义**，`IpcContracts` 里再 spread 进来。
 */

import { z } from 'zod';

import { DocContentSchema, ExportResultSchema, ImportPlanSchema } from './import-schemas';

/** 导入 / 导出通道。 */
export const IMPORT_EXPORT_CONTRACTS = {
  // IMP-01：导入。scan 只分析不写盘；run 逐条执行并产出进度事件。
  'import.list': {
    channel: 'import.list',
    input: z.object({}).strict(),
    output: z
      .object({
        importers: z.array(
          z
            .object({
              id: z.string(),
              label: z.string(),
              description: z.string(),
              acceptsDirs: z.boolean(),
              acceptsUrl: z.boolean(),
              extensions: z.array(z.string()),
              pro: z.boolean(),
            })
            .strict(),
        ),
      })
      .strict(),
  },
  'import.scan': {
    channel: 'import.scan',
    input: z
      .object({
        importerId: z.string().min(1),
        sourceDir: z.string().min(1).max(4096),
        targetDir: z.string().max(1024),
        onConflict: z.enum(['skip', 'rename', 'overwrite']),
      })
      .strict(),
    output: ImportPlanSchema,
  },
  'import.run': {
    channel: 'import.run',
    input: z
      .object({
        importerId: z.string().min(1),
        sourceDir: z.string().min(1).max(4096),
        targetDir: z.string().max(1024),
        onConflict: z.enum(['skip', 'rename', 'overwrite']),
      })
      .strict(),
    output: z
      .object({
        report: z
          .object({
            importerId: z.string(),
            targetDir: z.string(),
            startedAt: z.number(),
            finishedAt: z.number(),
            cancelled: z.boolean(),
            results: z.array(
              z
                .object({
                  source: z.string(),
                  targetPath: z.string(),
                  status: z.enum(['ok', 'skipped', 'renamed', 'overwritten', 'failed']),
                  error: z.string().optional(),
                })
                .strict(),
            ),
            warnings: z.array(z.string()),
            stats: z
              .object({
                ok: z.number().int().nonnegative(),
                skipped: z.number().int().nonnegative(),
                failed: z.number().int().nonnegative(),
                bytes: z.number().int().nonnegative(),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
  },

  // EXP-01：导出。Markdown zip / HTML / PDF 三种格式共用一条通道。
  'export.run': {
    channel: 'export.run',
    input: z
      .object({
        format: z.enum(['markdown-zip', 'html', 'pdf', 'docx']),
        paths: z.array(z.string().max(4096)).min(1).max(2000),
        convertWikiLinks: z.boolean().optional(),
        inlineImages: z.boolean().optional(),
        // 不传则只返回 base64，由 renderer 触发下载。
        savePath: z.string().max(4096).optional(),
      })
      .strict(),
    output: ExportResultSchema,
  },

  /**
   * 批量导出（EXP-02）：把多个路径按格式导出到**一个目录**。
   *
   * 与 `export.run` 的区别：那个返回单个文件的 base64/保存路径，
   * 适合「导出当前这篇」；批量导出必然产出多个文件，只能落到目录里。
   */
  'export.batch': {
    channel: 'export.batch',
    input: z
      .object({
        format: z.enum(['markdown-zip', 'html', 'pdf', 'docx']),
        paths: z.array(z.string().max(4096)).min(1).max(2000),
        targetDir: z.string().min(1).max(4096),
        convertWikiLinks: z.boolean().optional(),
        inlineImages: z.boolean().optional(),
      })
      .strict(),
    output: z
      .object({
        wrote: z.array(
          z.object({ path: z.string(), bytes: z.number().int().nonnegative() }).strict(),
        ),
        failed: z.array(z.object({ path: z.string(), error: z.string() }).strict()),
        cancelled: z.boolean(),
      })
      .strict(),
  },

  // PV-03：文档解析。读二进制 + 抽结构与文本，主进程做（renderer 读不了 fs）。
  'vault.readDoc': {
    channel: 'vault.readDoc',
    input: z.object({ relPath: z.string().max(4096) }).strict(),
    output: DocContentSchema,
  },
  'vault.readPreview': {
    channel: 'vault.readPreview',
    input: z.object({ relPath: z.string().min(1).max(4096) }).strict(),
    output: z
      .object({
        format: z.enum(['pdf', 'pptx', 'html']),
        bytes: z.instanceof(Uint8Array),
      })
      .strict(),
  },
} as const;
