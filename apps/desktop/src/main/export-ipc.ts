/**
 * export.* 的 IPC 处理器（EXP-01）。
 *
 * 只做转发；未给 `savePath` 时把字节流以 base64 返回，让 renderer 用 Blob 触发下载。
 */

import type { IpcOutput } from '@zznote/shared';

import { runBatchExport } from './export-batch';
import { runExport, type ExportInput } from './export-service';
import { track, trackError } from './telemetry-state';
import { handleIpc } from './ipc';

export const exportHandlers = {
  'export.batch': (raw: unknown) =>
    handleIpc('export.batch', raw, (input) =>
      runBatchExport({
        format: input.format,
        paths: input.paths,
        targetDir: input.targetDir,
        convertWikiLinks: input.convertWikiLinks,
        inlineImages: input.inlineImages,
      }),
    ),

  'export.run': (raw: unknown) =>
    handleIpc('export.run', raw, async (input) => {
      const typed = input as ExportInput;
      try {
        const result = await runExport(typed);
        // PLT-05：只记格式，不记文件名与内容。
        track('export_completed', { format: typed.format });
        return result as IpcOutput<'export.run'>;
      } catch (error) {
        trackError({ code: 'export_failed', module: 'export-ipc', error });
        throw error;
      }
    }),
};
