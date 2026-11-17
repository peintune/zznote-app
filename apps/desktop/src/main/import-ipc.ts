/**
 * import.* 的 IPC 处理器（IMP-01）。
 *
 * 只做「转发 + 错误包装」，业务在 `import-service.ts`。
 */

import type { IpcOutput } from '@zznote/shared';

import { handleIpc } from './ipc';
import { runImport, scanImport, serializeImporters } from './import-service';
import { sizeBucket as bucket } from '@zznote/platform';

import { track, trackError } from './telemetry-state';

export const importHandlers = {
  'import.list': (raw: unknown) =>
    handleIpc('import.list', raw, async () => ({ importers: serializeImporters() })),

  'import.scan': (raw: unknown) =>
    handleIpc('import.scan', raw, async (input) => {
      const plan = await scanImport(input);
      return plan as IpcOutput<'import.scan'>;
    }),

  'import.run': (raw: unknown) =>
    handleIpc('import.run', raw, async (input) => {
      try {
        const { report } = await runImport(input);
        // PLT-05：只记导入器 id、数量分档、成功率、耗时——不记任何文件名或路径。
        // 成功率的分子是 `status === 'ok'`（跳过与覆盖算「处理成功」，
        // `failed` 才是失败），分母是图片等非笔记条目之外的笔记数。
        const results = report.results;
        const succeeded = results.filter((item) => item.status !== 'failed').length;
        track('import_completed', {
          importer: report.importerId,
          items: bucket(results.length),
          success: bucket(succeeded),
          duration_ms: report.finishedAt - report.startedAt,
        });
        return { report } as IpcOutput<'import.run'>;
      } catch (error) {
        trackError({ code: 'import_failed', module: 'import-ipc', error });
        throw error;
      }
    }),
};
