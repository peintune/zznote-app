/**
 * `capture.*` 的 IPC 处理器（ED-08）。只做转发，规则在 `notes-service` 与 `capture-service`。
 */

import { ZZ_ERROR_CODES, ZzError, type IpcInput } from '@zznote/shared';

import { captureService } from './capture-service';
import { handleIpc } from './ipc';
import { appendCapture } from './notes-service';
import { activeVault } from './vault-service';
import { track } from './telemetry-state';

function requireService(): NonNullable<ReturnType<typeof captureService>> {
  const service = captureService();
  if (!service) throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, 'capture service not started');
  return service;
}

export const captureHandlers = {
  'capture.append': (raw: unknown) =>
    handleIpc('capture.append', raw, async (input: IpcInput<'capture.append'>) => {
      const result = await appendCapture(activeVault(), input);
      track('note_created', { source: 'capture' });
      return result;
    }),

  'capture.state': (raw: unknown) =>
    handleIpc('capture.state', raw, () => {
      const vault = activeVault();
      const prefs = requireService().prefs();
      return {
        hasVault: Boolean(vault),
        // 只给显示名，不给路径（路径是隐私字段，小窗也不需要）。
        vaultName: vault ? (vault.root.split(/[\\/]/).filter(Boolean).pop() ?? null) : null,
        accelerator: prefs.accelerator,
        shortcutEnabled: prefs.globalShortcut,
        shortcutRegistered: prefs.registered,
      };
    }),

  'capture.open': (raw: unknown) =>
    handleIpc('capture.open', raw, () => {
      requireService().window.show();
      return { shown: true as const };
    }),

  'capture.hide': (raw: unknown) =>
    handleIpc('capture.hide', raw, () => {
      requireService().window.hide();
      return { hidden: true as const };
    }),

  'capture.getPrefs': (raw: unknown) =>
    handleIpc('capture.getPrefs', raw, () => requireService().prefs()),

  'capture.setPrefs': (raw: unknown) =>
    handleIpc('capture.setPrefs', raw, (input: IpcInput<'capture.setPrefs'>) =>
      requireService().setPrefs({
        ...(input.globalShortcut === undefined ? {} : { globalShortcut: input.globalShortcut }),
        ...(input.accelerator === undefined ? {} : { accelerator: input.accelerator }),
      }),
    ),
};
