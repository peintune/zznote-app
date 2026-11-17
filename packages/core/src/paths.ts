import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import type { ResolvedPath } from './types';

function outside(reason: string): never {
  // 只写原因，不把用户路径写进错误（隐私规则 13）。
  throw new ZzError(ZZ_ERROR_CODES.ZZ_PATH_OUTSIDE_VAULT, `path rejected: ${reason}`);
}

export function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

/**
 * 相对路径的词法规范化：统一 / 分隔，拒绝绝对路径、.. 段和反斜杠。
 * 空字符串表示笔记库根目录本身。
 */
export function normalizeRelative(relPath: string): string {
  if (relPath.includes('\0')) outside('NUL byte');
  if (relPath.includes('\\')) outside('backslash separator');
  if (relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) outside('absolute path');
  const segments = relPath.split('/');
  if (segments.some((segment) => segment === '..')) outside('parent segment');
  const normalized = path.posix.normalize(relPath);
  if (normalized === '..' || normalized.startsWith('../')) outside('traversal');
  if (normalized === '.' || normalized === './') return '';
  return normalized.replace(/^\.\//, '');
}

/**
 * 求一个（可能尚不存在的）路径在 realpath 之后的实际位置。
 * 新建文件时目标不存在，必须逐级向上找到存在的祖先并 realpath 它，
 * 否则「vault/链接到外部的目录/new.md」会绕过符号链接守卫。
 */
async function physicalPath(absolute: string): Promise<{ real: string; exists: boolean }> {
  try {
    return { real: await realpath(absolute), exists: true };
  } catch (error) {
    if (!isErrno(error, 'ENOENT')) throw error;
  }
  let cursor = absolute;
  const suffix: string[] = [];
  for (;;) {
    const parent = path.dirname(cursor);
    if (parent === cursor) return { real: absolute, exists: false };
    suffix.unshift(path.basename(cursor));
    try {
      const parentReal = await realpath(parent);
      return { real: path.join(parentReal, ...suffix), exists: false };
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error;
      cursor = parent;
    }
  }
}

/**
 * 所有文件 API 的唯一入口（手册 03）：词法规范化 → 前缀检查 → realpath 前缀检查。
 * 拒绝 .. 穿越、绝对路径，以及指向笔记库外的符号链接（含父目录是链接的情况）。
 */
export async function resolveInVault(vaultRoot: string, relPath: string): Promise<ResolvedPath> {
  const root = path.resolve(vaultRoot);
  const relative = normalizeRelative(relPath);
  const absolute = relative === '' ? root : path.resolve(root, relative);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) outside('lexical escape');

  let rootReal: string;
  try {
    rootReal = await realpath(root);
    if (!(await stat(rootReal)).isDirectory()) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'vault root is not a directory');
    }
  } catch (error) {
    if (error instanceof ZzError) throw error;
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'vault root is not accessible', error);
  }

  const physical = await physicalPath(absolute);
  if (physical.real !== rootReal && !physical.real.startsWith(rootReal + path.sep)) {
    outside('symlink escape');
  }
  return { absolute, relative, rootReal, exists: physical.exists };
}

/** 绝对路径转笔记库内相对路径，统一用 / 分隔。 */
export function toVaultRelative(root: string, absolute: string): string {
  const relative = path.relative(root, absolute);
  return relative.split(path.sep).join('/');
}
