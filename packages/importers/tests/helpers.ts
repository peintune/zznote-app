/**
 * 导入框架测试的共享夹具。
 *
 * 抽出来是因为测试拆成了两个文件（安全规则 / 执行流程），
 * 而「建临时源目录」和「内存目标」两边都要用。重复写两遍的话，
 * 哪天改了 TargetFs 的形状就得改两处。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDirectorySource } from '../src/directory-source';
import type { ImportContext, TargetFs } from '../src/types';

/** 本次测试创建的临时目录，`cleanup()` 统一删除。 */
const tempDirs: string[] = [];

/**
 * 建一个源目录，键是相对路径、值是内容。
 *
 * 值可以是字符串或字节：`.tnote` 迁移要验证「图片字节真的被复制了」，
 * 只有字符串版本的话，测试夹具里就只能放伪内容，断言「复制成功」也就失去了意义。
 */
export function makeSourceDir(files: Record<string, string | Uint8Array>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zznote-imp-'));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const target = path.join(dir, relPath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return dir;
}

/** 删除本次测试建的全部临时目录。 */
export function cleanup(): void {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
}

/** 内存目标，便于断言写入了什么。 */
export function memoryTarget(): TargetFs & {
  texts: Map<string, string>;
  binaries: Map<string, number>;
} {
  const texts = new Map<string, string>();
  const binaries = new Map<string, number>();
  return {
    texts,
    binaries,
    async writeText(relPath, content) {
      texts.set(relPath, content);
    },
    async writeBinary(relPath, data) {
      binaries.set(relPath, data.byteLength);
    },
    async exists(relPath) {
      return texts.has(relPath) || binaries.has(relPath);
    },
  };
}

/** 组装导入上下文。 */
export function makeContext(source: string, target: TargetFs, targetDir = '导入/x'): ImportContext {
  return {
    source: createDirectorySource(source),
    target,
    targetDir,
    onConflict: 'rename',
  };
}
