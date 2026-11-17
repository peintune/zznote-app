/**
 * 基于本地目录的 `SourceFs` 实现（IMP-01）。
 *
 * 只在 Node 侧用（主进程 / 测试）。renderer 读不了文件系统，也不该能读。
 *
 * 关键约束：**所有路径都先过 `checkRelativePath`**。源目录可能包含
 * 恶意的符号链接或 `..`，`readText('../../etc/passwd')` 必须被挡住，
 * 而不是靠「调用方不会这么传」来保证。
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { checkRelativePath } from './safety';
import type { SourceEntry, SourceFs } from './types';

/** 忽略的目录名：这些不属于「笔记内容」。 */
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.obsidian', '.trash', '.DS_Store']);

/** 创建基于目录的源。 */
export function createDirectorySource(root: string): SourceFs {
  const absoluteRoot = path.resolve(root);

  /** 把相对路径解析成绝对路径，并确保没有跑出 root。 */
  const resolve = (relPath: string): string => {
    if (relPath === '' || relPath === '.') return absoluteRoot;

    const check = checkRelativePath(relPath);
    if (!check.ok) {
      throw new Error(`非法源路径（${check.reason}）：${relPath}`);
    }

    const absolute = path.resolve(absoluteRoot, relPath);
    // 二次确认：`path.resolve` 之后再比一次，能挡住符号链接之外的所有绕过。
    if (absolute !== absoluteRoot && !absolute.startsWith(absoluteRoot + path.sep)) {
      throw new Error(`源路径越界：${relPath}`);
    }
    return absolute;
  };

  return {
    root: absoluteRoot,

    async list(dir = ''): Promise<SourceEntry[]> {
      const absolute = resolve(dir);
      const entries = await readdir(absolute, { withFileTypes: true });
      const out: SourceEntry[] = [];

      for (const entry of entries) {
        if (IGNORED_DIRS.has(entry.name)) continue;

        const relPath = dir === '' ? entry.name : `${dir}/${entry.name}`;

        if (entry.isDirectory()) {
          out.push({ path: relPath, kind: 'directory', size: 0 });
          continue;
        }
        if (!entry.isFile()) continue;

        // 符号链接指向哪里不可控，直接跳过（并让上层给出警告）。
        const info = await stat(resolve(relPath)).catch(() => null);
        if (!info) continue;
        out.push({ path: relPath, kind: 'file', size: info.size });
      }

      return out.sort((a, b) => a.path.localeCompare(b.path));
    },

    async readText(relPath) {
      return readFile(resolve(relPath), 'utf8');
    },

    async readBinary(relPath) {
      const buffer = await readFile(resolve(relPath));
      // 复制一份：Node 的 Buffer 是 Uint8Array 的子类，但底层可能共享内存池，
      // 传给 IPC 前独立出来更安全。
      return new Uint8Array(buffer);
    },
  };
}

/** `walkSource` 的选项。 */
export interface WalkOptions {
  /** 是否把目录条目也放进 `files`（`kind === 'directory'`）。 */
  includeDirs?: boolean;
}

/**
 * 递归列出全部文件（含大小），带深度限制。
 *
 * `options.includeDirs` 为真时把目录条目也放进 `files`——HTML 导入器需要知道
 * `xxx_files/` 目录是否存在，而只看文件列表是看不出来的（空目录不含文件）。
 */
export async function walkSource(
  source: SourceFs,
  dir = '',
  depth = 0,
  options: WalkOptions = {},
): Promise<{ files: SourceEntry[]; warnings: string[] }> {
  const files: SourceEntry[] = [];
  const warnings: string[] = [];

  if (depth > 32) {
    warnings.push(`${dir || '.'}：目录层级超过 32，已跳过`);
    return { files, warnings };
  }

  let entries: SourceEntry[];
  try {
    entries = await source.list(dir);
  } catch (caught) {
    warnings.push(
      `${dir || '.'}：无法读取（${caught instanceof Error ? caught.message : caught}）`,
    );
    return { files, warnings };
  }

  for (const entry of entries) {
    if (entry.kind === 'file') {
      files.push(entry);
      continue;
    }
    // `includeDirs` 为真时把目录条目也收进来：html 导入器要判断 `xxx_files/`
    // 是否存在，而只看文件列表看不出空目录。
    if (options.includeDirs === true) files.push(entry);

    const nested = await walkSource(source, entry.path, depth + 1, options);
    files.push(...nested.files);
    warnings.push(...nested.warnings);
  }

  return { files, warnings };
}
