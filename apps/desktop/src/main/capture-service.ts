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

export interface CapturePrefsView {
  globalShortcut: boolean;
  accelerator: string;
  registered: boolean;
}

interface CaptureService {
  readonly window: CaptureWindow;
  readonly shortcut: CaptureShortcut;
  prefs(): CapturePrefsView;
  /**
   * 改开关和/或快捷键。快捷键改失败时**保留旧键**，并通过返回值的 `registered` 告诉界面真实状态。
   * `accelerator` 为空表示只改开关。
   */
  setPrefs(input: { globalShortcut?: boolean; accelerator?: string }): CapturePrefsView;
  stop(): void;
}

let service: CaptureService | null = null;

const prefsFile = (): string => path.join(app.getPath('userData'), 'capture-prefs.json');

export function startCaptureService(distDir: string): CaptureService {
  if (service) return service;

  const window = createCaptureWindow(distDir);
  // 常驻隐藏：实测不预创建时，第一次按键要等 150~740ms 才能打字（要加载整页）。
  window.preload();
  const stored = readCapturePrefs(prefsFile());
  const shortcut = createCaptureShortcut(globalShortcut, () => window.toggle(), stored.accelerator);
  let enabled = stored.globalShortcut;

  // E2E 里不抢真实的全局快捷键：开发者机器上跑测试时不该把自己的快捷键占掉。
  if (enabled && !isE2E()) {
    if (!shortcut.enable()) {
      logger.warn(`[capture] 快捷键 ${shortcut.accelerator()} 被其它程序占用，未能注册`);
    }
  }

  const view = (): CapturePrefsView => ({
    globalShortcut: enabled,
    accelerator: shortcut.accelerator(),
    registered: shortcut.registered(),
  });

  service = {
    window,
    shortcut,
    prefs: view,
    setPrefs(input) {
      // 先改快捷键，再改开关：开关关闭时快捷键不注册，所以顺序决定了最终状态是否一致。
      if (input.accelerator !== undefined && input.accelerator !== shortcut.accelerator()) {
        if (isE2E()) {
          // E2E 里不占真实快捷键，只记下新值，让界面与偏好一致。
          shortcut.recordOnly(input.accelerator);
        } else if (!shortcut.change(input.accelerator)) {
          logger.warn(`[capture] 快捷键 ${input.accelerator} 被其它程序占用，保留原快捷键`);
        }
      }
      if (input.globalShortcut !== undefined) {
        enabled = input.globalShortcut;
        if (enabled) {
          if (!isE2E()) shortcut.enable();
        } else {
          shortcut.disable();
        }
      }
      writeCapturePrefs(prefsFile(), {
        globalShortcut: enabled,
        accelerator: shortcut.accelerator(),
      });
      return view();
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
