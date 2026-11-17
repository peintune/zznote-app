import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

import { isErrno } from './paths';
import type { FileVersion } from './types';

export function hashContent(content: Uint8Array | string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** 读取文件当前版本；文件不存在返回 null。 */
export async function readFileVersion(absolute: string): Promise<FileVersion | null> {
  try {
    const [info, data] = await Promise.all([stat(absolute), readFile(absolute)]);
    return { hash: hashContent(data), mtimeMs: info.mtimeMs, size: info.size };
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return null;
    throw error;
  }
}

/**
 * 手册 03 的冲突检测：内容 hash 变了就是被外部改过，绝不静默覆盖。
 * mtime 只作为辅助证据（文件系统精度差异不算内容变化）。
 */
export function isUnchanged(current: FileVersion | null, expected: FileVersion | null): boolean {
  if (current === null || expected === null) return current === expected;
  return current.hash === expected.hash;
}
