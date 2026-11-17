/**
 * 「这个文件能不能交给系统打开」的判断（UI-03）。
 *
 * 独立成模块而不是留在 `vault-ipc.ts`：这是唯一一处安全判定，
 * 想单测它就得能直接 import，而 `vault-ipc.ts` 一 import 就会拉进 electron。
 */

import { stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * 双击即执行的常见后缀。
 *
 * 不用 MIME 判断：`mime-types` 之类的库对 `.sh`/`.command` 都返回文本类型，
 * 而「系统打开」在 macOS/Windows 上都会按后缀或执行位真的去跑它们。
 */
export const EXECUTABLE_SUFFIXES = [
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.scr',
  '.msi',
  '.sh',
  '.bash',
  '.zsh',
  '.command',
  '.app',
  '.dmg',
  '.pkg',
  '.desktop',
  '.run',
] as const;

/** 后缀命中就算可执行（不碰磁盘，同步、可单测）。 */
export function hasExecutableSuffix(absolutePath: string): boolean {
  const base = path.basename(absolutePath).toLowerCase();
  return EXECUTABLE_SUFFIXES.some((suffix) => base.endsWith(suffix));
}

/**
 * 完整判定：后缀命中，或 POSIX 上有任意执行位。
 *
 * 执行位这一条很重要——用户从网上下载的二进制往往没有上述任何后缀，
 * 但有 `0755`，双击一样会跑起来。
 */
export async function isExecutable(absolutePath: string): Promise<boolean> {
  if (hasExecutableSuffix(absolutePath)) return true;
  try {
    const info = await stat(absolutePath);
    // 0o111：任意一个执行位。目录也有执行位，但调用方只对文件用它。
    if (info.isDirectory()) return false;
    return (info.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}
