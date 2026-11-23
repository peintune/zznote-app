import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

import { isErrno, writeFileAtomic, type Vault } from '@zznote/core';
import { AgentPathSchema, ZZ_ERROR_CODES, ZzError, type LegacyAgentAction } from '@zznote/shared';

/** Agent 只处理用户能在文件树里定位的真实路径。 */
export async function resolveAgentPath(vault: Vault, relPath: string) {
  if (!AgentPathSchema.safeParse(relPath).success) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '请使用库内可见的相对路径。');
  }
  const resolved = await vault.resolve(relPath);
  const parent = await realpath(
    relPath && !resolved.exists ? path.dirname(resolved.absolute) : resolved.absolute,
  );
  const expected = path.resolve(resolved.rootReal, relPath);
  const actual = relPath && !resolved.exists ? path.join(parent, path.basename(relPath)) : parent;
  if (actual.normalize('NFC') !== expected.normalize('NFC')) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '助手无法操作符号链接或路径别名。');
  }
  return resolved;
}

export async function checkAgentAction(vault: Vault, action: LegacyAgentAction) {
  const target = action.kind === 'move' ? action.to : action.path;
  const directory = path.posix.dirname(target);
  const parent = await resolveAgentPath(vault, directory === '.' ? '' : directory);
  if (!parent.exists || !(await lstat(parent.absolute)).isDirectory()) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '目标文件夹不存在。');
  }
  const destination = await resolveAgentPath(vault, target);
  if (destination.exists) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, '目标位置已有同名文件或文件夹。');
  }
  if (action.kind === 'move') {
    const source = await resolveAgentPath(vault, action.from);
    if (!source.exists)
      throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '要移动的条目已不存在。');
    if (
      action.to.startsWith(`${action.from}/`) ||
      path.posix.basename(action.from) !== path.posix.basename(action.to)
    ) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '请将条目移到其他目录并保留原文件名。');
    }
  }
  return destination;
}

export async function applyAgentAction(vault: Vault, action: LegacyAgentAction): Promise<void> {
  const target = await checkAgentAction(vault, action);
  if (action.kind === 'move') {
    await vault.move(action.from, action.to);
    return;
  }
  try {
    await writeFileAtomic(target.absolute, action.content, { exclusive: true });
  } catch (error) {
    if (isErrno(error, 'EEXIST')) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, '已有同名报告。');
    }
    throw error;
  }
}
