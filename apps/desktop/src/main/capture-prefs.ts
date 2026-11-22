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

export interface CapturePrefs {
  /** 是否启用全局快捷键。 */
  globalShortcut: boolean;
}

export const DEFAULT_CAPTURE_PREFS: CapturePrefs = { globalShortcut: true };

export function readCapturePrefs(file: string): CapturePrefs {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { globalShortcut?: unknown };
    return typeof raw.globalShortcut === 'boolean'
      ? { globalShortcut: raw.globalShortcut }
      : { ...DEFAULT_CAPTURE_PREFS };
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
