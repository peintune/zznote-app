/**
 * 全局快速记录的偏好（ED-08）：只有一个布尔值「是否启用全局快捷键」。
 *
 * 单独成文件，不依赖 Electron：路径由调用方传入，测试里直接给临时目录。
 *
 * 默认**开启**，与手册 04「默认 `Alt+Space`」一致。但它是用户电脑上的全局行为，
 * 必须有地方关掉：设置页的开关，和「被别的软件占用」时的明确提示。
 *
 * 读不到、读到坏数据，都回到默认值（开启）。关闭是用户的明确选择，
 * 所以关闭时写 `false` 落盘，而不是删文件。
 */

import { readFileSync, renameSync, writeFileSync } from 'node:fs';

import { DEFAULT_ACCELERATOR, isValidAccelerator } from '@zznote/shared';

export interface CapturePrefs {
  /** 是否启用全局快捷键。 */
  globalShortcut: boolean;
  /** 快捷键，Electron 的加速键写法（如 `CommandOrControl+Shift+Space`）。 */
  accelerator: string;
}

export const DEFAULT_CAPTURE_PREFS: CapturePrefs = {
  globalShortcut: true,
  accelerator: DEFAULT_ACCELERATOR,
};

export function readCapturePrefs(file: string): CapturePrefs {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as {
      globalShortcut?: unknown;
      accelerator?: unknown;
    };
    const globalShortcut =
      typeof raw.globalShortcut === 'boolean'
        ? raw.globalShortcut
        : DEFAULT_CAPTURE_PREFS.globalShortcut;
    // 旧版文件没有 accelerator 字段，或者字段不合法：都回到默认值，而不是把坏值交给 Electron。
    const accelerator =
      typeof raw.accelerator === 'string' && isValidAccelerator(raw.accelerator)
        ? raw.accelerator
        : DEFAULT_ACCELERATOR;
    return { globalShortcut, accelerator };
  } catch {
    return { ...DEFAULT_CAPTURE_PREFS };
  }
}

/** 先写临时文件再改名：写到一半被杀也不会留下半截 JSON。写失败不抛，由调用方决定提示。 */
export function writeCapturePrefs(file: string, prefs: CapturePrefs): boolean {
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(prefs), { mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}
