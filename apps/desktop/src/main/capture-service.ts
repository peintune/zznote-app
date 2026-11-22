/**
 * 全局快速记录的主进程服务（ED-08）：把「快捷键、小窗、偏好」装在一起。
 *
 * 只持有状态，不含业务规则：往收集箱写一条仍是 `notes-service.appendCapture`
 * （侧栏按钮、小窗、将来的别的入口走同一个写入函数，格式不会出现两份）。
 */

import path from 'node:path';

import { app, globalShortcut } from 'electron';

import { createCaptureShortcut, type CaptureShortcut } from './capture-shortcut';
import { readCapturePrefs, writeCapturePrefs } from './capture-prefs';
import { createCaptureWindow, type CaptureWindow } from './capture-window';
import { logger } from './logger';
import { isE2E } from './paths';

interface CaptureService {
  readonly window: CaptureWindow;
  readonly shortcut: CaptureShortcut;
  prefs(): { globalShortcut: boolean; registered: boolean };
  setPrefs(enabled: boolean): { globalShortcut: boolean; registered: boolean };
  stop(): void;
}

let service: CaptureService | null = null;

const prefsFile = (): string => path.join(app.getPath('userData'), 'capture-prefs.json');

export function startCaptureService(distDir: string): CaptureService {
  if (service) return service;

  const window = createCaptureWindow(distDir);
  // 常驻隐藏：实测不预创建时，第一次按键要等 150~740ms 才能打字（要加载整页）。
  window.preload();
  const shortcut = createCaptureShortcut(globalShortcut, () => window.toggle());
  let enabled = readCapturePrefs(prefsFile()).globalShortcut;

  // E2E 里不抢真实的全局快捷键：开发者机器上跑测试时不该把自己的 Alt+Space 占掉。
  if (enabled && !isE2E()) {
    if (!shortcut.enable()) {
      logger.warn('[capture] 全局快捷键被其它程序占用，未能注册');
    }
  }

  service = {
    window,
    shortcut,
    prefs: () => ({ globalShortcut: enabled, registered: shortcut.registered() }),
    setPrefs(next) {
      enabled = next;
      writeCapturePrefs(prefsFile(), { globalShortcut: next });
      if (next) {
        if (!isE2E() && !shortcut.enable()) {
          logger.warn('[capture] 全局快捷键被其它程序占用，未能注册');
        }
      } else {
        shortcut.disable();
      }
      return { globalShortcut: enabled, registered: shortcut.registered() };
    },
    stop() {
      shortcut.disable();
      window.destroy();
    },
  };
  return service;
}

export function captureService(): CaptureService | null {
  return service;
}
