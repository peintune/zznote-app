/**
 * `template.*` / `daily.*` / `capture.*` / `history.*` 的 IPC 处理器（ED-06）。
 *
 * 只做转发：业务逻辑在 `notes-service.ts` 与 `@zznote/core`，
 * 这样「模板变量怎么替换」「保留几份快照」这些规则能脱离 Electron 单测。
 */

import type { IpcInput, IpcOutput } from '@zznote/shared';

import {
  appendCapture,
  listHistory,
  listTemplates,
  openDailyNote,
  readHistory,
  renderTemplateFile,
  restoreHistory,
} from './notes-service';
import { handleIpc } from './ipc';
import { activeVault } from './vault-service';
import { track } from './telemetry-state';

export const notesHandlers = {
  'template.list': (raw: unknown) =>
    handleIpc('template.list', raw, () => listTemplates(activeVault())),

  'template.render': (raw: unknown) =>
    handleIpc('template.render', raw, (input: IpcInput<'template.render'>) =>
      renderTemplateFile(activeVault(), input),
    ),

  'daily.open': (raw: unknown) =>
    handleIpc('daily.open', raw, async (input: IpcInput<'daily.open'>) => {
      const result = await openDailyNote(activeVault(), input);
      // PLT-05：只在**首次创建**时打点（每次打开都打会把「打开日记」误当成「新建笔记」）。
      if (result.created) track('note_created', { source: 'daily' });
      return result;
    }),

  'capture.append': (raw: unknown) =>
    handleIpc('capture.append', raw, async (input: IpcInput<'capture.append'>) => {
      const result = await appendCapture(activeVault(), input);
      track('note_created', { source: 'capture' });
      return result;
    }),

  'history.list': (raw: unknown) =>
    handleIpc('history.list', raw, (input: IpcInput<'history.list'>) =>
      listHistory(activeVault(), input),
    ),

  'history.read': (raw: unknown) =>
    handleIpc('history.read', raw, (input: IpcInput<'history.read'>) =>
      readHistory(activeVault(), input),
    ),

  'history.restore': (raw: unknown) =>
    handleIpc('history.restore', raw, (input: IpcInput<'history.restore'>) =>
      restoreHistory(activeVault(), input),
    ),
};

export type NotesHandlers = typeof notesHandlers;
export type NotesOutput = IpcOutput<'history.list'>;
