import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { writeFileAtomic, type AtomicWriteOptions } from './atomic-write';
import { readFileVersion, isUnchanged } from './file-version';
import { parseFrontmatter } from './frontmatter';
import { parseLinks, parseTags } from './links';
import { isErrno, resolveInVault, toVaultRelative } from './paths';
import {
  buildRenameMap,
  collectReferenceEdits,
  type RenameMap,
  type ReferenceEdit,
  type ScanTarget,
} from './references';
import type {
  EntryInfo,
  FileVersion,
  ParsedFrontmatter,
  ParsedLink,
  ParsedTag,
  ResolvedPath,
  TrashFn,
  VaultOptions,
} from './types';

export interface ReadResult {
  content: string;
  version: FileVersion;
  frontmatter: ParsedFrontmatter;
  links: ParsedLink[];
  tags: ParsedTag[];
}

export interface WriteOptions extends AtomicWriteOptions {
  /** 打开文件时记下的版本；不确定时必须传，避免静默覆盖。 */
  expected?: FileVersion | null;
  /** 用户在冲突对话框里明确选择「覆盖」时才为 true。 */
  force?: boolean;
  /** 保持原文件的 LF / CRLF 风格（手册 03）。 */
  preserveNewline?: boolean;
}

/** 把新内容换成原文件使用的换行风格，已是 CRLF 的内容不重复转换。 */
export function preserveLineEndings(original: string, content: string): string {
  if (!original.includes('\r\n')) return content;
  return content.replace(/\r\n|\n/g, '\r\n');
}

/**
 * 手册 03 的兜底回收站：把文件移到 .zznote/trash/（保留位置）。
 * 桌面端注入 Electron 的 shell.trashItem，纯 Node 进程与 E2E 用这个实现。
 */
export function createVaultTrashFn(root: string): TrashFn {
  return async (absolute: string): Promise<void> => {
    const dir = path.join(root, '.zznote', 'trash');
    await mkdir(dir, { recursive: true });
    const nonce = randomBytes(3).toString('hex');
    const target = path.join(dir, `${Date.now()}-${nonce}-${path.basename(absolute)}`);
    await rename(absolute, target);
  };
}

export class Vault {
  readonly root: string;
  private readonly trashFn?: TrashFn;

  constructor(root: string, options: VaultOptions = {}) {
    this.root = path.resolve(root);
    this.trashFn = options.trashFn;
  }

  resolve(relPath: string): Promise<ResolvedPath> {
    return resolveInVault(this.root, relPath);
  }

  async read(relPath: string): Promise<ReadResult> {
    const resolved = await this.resolve(relPath);
    let content: string;
    try {
      content = await readFile(resolved.absolute, 'utf8');
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'EISDIR')) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'file is not readable', error);
      }
      throw error;
    }
    const version = await readFileVersion(resolved.absolute);
    if (!version) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'file disappeared');
    const frontmatter = parseFrontmatter(content);
    return {
      content,
      version,
      frontmatter,
      links: parseLinks(frontmatter.body),
      tags: parseTags(frontmatter.body, frontmatter.known.tags ?? []),
    };
  }

  /** 原子写入 + 外部修改冲突检测，成功返回新的磁盘版本。 */
  async write(relPath: string, content: string, options: WriteOptions = {}): Promise<FileVersion> {
    const resolved = await this.resolve(relPath);
    const current = await readFileVersion(resolved.absolute);
    const expected = options.expected;
    if (!options.force) {
      if (expected === undefined && current) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, 'file already exists');
      }
      if (expected === null && current) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, 'file created externally');
      }
      if (expected) {
        if (!current)
          throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'file deleted externally');
        if (!isUnchanged(current, expected)) {
          throw new ZzError(ZZ_ERROR_CODES.ZZ_EXTERNAL_CONFLICT, 'file changed on disk');
        }
      }
    }

    // 父目录不存在时自动创建。
    //
    // 与 `writeBinary` 保持一致：两处行为不同会让调用方需要记住「哪种写要自己 mkdir」。
    // `mkdir` 对已存在目录是 no-op，不影响「文件已存在就报错」的语义（那由上面的版本检查负责）。
    await mkdir(path.dirname(resolved.absolute), { recursive: true });

    let payload = content;
    if (options.preserveNewline !== false && current) {
      const original = await readFile(resolved.absolute, 'utf8');
      payload = preserveLineEndings(original, content);
    }
    await writeFileAtomic(resolved.absolute, payload, {
      onBeforeRename: options.onBeforeRename,
    });
    const version = await readFileVersion(resolved.absolute);
    if (!version) throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, 'write did not persist');
    return version;
  }

  async move(
    from: string,
    to: string,
    options: { overwrite?: boolean } = {},
  ): Promise<{ from: string; to: string }> {
    const source = await this.resolve(from);
    const destination = await this.resolve(to);
    if (!source.exists) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'source is missing');
    if (destination.exists && !options.overwrite) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, 'destination exists');
    }
    await mkdir(path.dirname(destination.absolute), { recursive: true });
    try {
      await rename(source.absolute, destination.absolute);
    } catch (error) {
      if (!isErrno(error, 'EXDEV')) throw error;
      // 跨设备时退化为复制后删除，仍由 rename 之外的路径保证目标完整。
      const data = await readFile(source.absolute);
      await writeFileAtomic(destination.absolute, data);
      await rm(source.absolute);
    }
    return { from: source.relative, to: destination.relative };
  }

  async deleteToTrash(relPath: string): Promise<void> {
    if (!this.trashFn) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_TRASH_UNAVAILABLE, 'trash handler is not injected');
    }
    const resolved = await this.resolve(relPath);
    if (!resolved.exists) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'file is missing');
    await this.trashFn(resolved.absolute);
  }

  /**
   * 预览重命名会影响哪些引用（CORE-02）。
   *
   * 只读，不落盘。调用方拿到清单后弹确认，再由 `renameWithReferences` 真正执行。
   * 扫描范围是**整个笔记库的 Markdown 文件**——引用可以从任何笔记指向目标。
   */
  async previewRename(fromPath: string, toPath: string): Promise<ReferenceEdit[]> {
    const map = buildRenameMap(fromPath, toPath);
    const targets = await this.collectMarkdown();
    return collectReferenceEdits(targets, map);
  }

  async previewQualifiedRenames(
    maps: readonly RenameMap[],
    signal?: AbortSignal,
  ): Promise<ReferenceEdit[][]> {
    const targets = await this.collectMarkdown(signal);
    return maps.map((map) => {
      signal?.throwIfAborted();
      return collectReferenceEdits(targets, map);
    });
  }

  /**
   * 重命名并更新引用（CORE-02）。
   *
   * 顺序很重要：**先改引用，再改名**。
   * 反过来的话，中途失败会留下「文件已改名但引用还指向旧名」的坏状态；
   * 先改引用即使中途失败，也只是「引用指向一个还不存在的新名」，用户再改一次即可。
   */
  async renameWithReferences(
    fromPath: string,
    toPath: string,
  ): Promise<{ moved: { from: string; to: string }; edits: ReferenceEdit[] }> {
    const edits = await this.previewRename(fromPath, toPath);

    for (const edit of edits) {
      // 用 `force` 是因为我们刚读过内容、马上写回，中间没有其它修改的机会。
      await this.write(edit.path, edit.after, { force: true });
    }

    const moved = await this.move(fromPath, toPath);
    return { moved, edits };
  }

  /** 收集库内所有 Markdown 文件的内容（跳过 .zznote 等隐藏目录）。 */
  private async collectMarkdown(signal?: AbortSignal): Promise<ScanTarget[]> {
    const out: ScanTarget[] = [];

    const walk = async (relDir: string): Promise<void> => {
      const entries = await this.list(relDir);
      for (const entry of entries) {
        signal?.throwIfAborted();
        const name = entry.path.split('/').pop() ?? entry.path;
        // 跳过隐藏目录与依赖目录：它们不属于笔记内容。
        if (name.startsWith('.') || name === 'node_modules') continue;

        if (entry.kind === 'directory') {
          await walk(entry.path);
          continue;
        }
        if (!/\.(md|markdown)$/i.test(entry.path)) continue;

        try {
          const result = await this.read(entry.path);
          out.push({ path: entry.path, content: result.content });
        } catch {
          // 单个文件读不到（权限、编码）不该阻断整个重命名流程。
        }
      }
    };

    await walk('');
    return out;
  }

  /**
   * 读二进制内容（EXP-01：导出时把图片内联进 HTML / 打进 zip）。
   *
   * 与 `read` 分开而不是给 `read` 加 `encoding` 参数：`read` 返回的是
   * 「内容 + 版本」，版本对二进制没有意义；混在一起会让调用方以为
   * 二进制文件也有冲突检测。
   */
  async readBinary(relPath: string): Promise<Uint8Array> {
    const resolved = await this.resolve(relPath);
    if (!resolved.exists) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'file not found');
    }
    const buffer = await readFile(resolved.absolute);
    return new Uint8Array(buffer);
  }

  /**
   * 写入二进制内容（ED-03：粘贴/拖入的图片）。
   *
   * 与 `write` 分开而不是给它加 `Buffer` 重载：
   * - `write` 有 frontmatter 换行风格、版本冲突等文本语义，二进制不需要；
   * - 图片没有「外部修改冲突」的概念，覆盖就是覆盖，但要**原子写**避免半张图。
   */
  async writeBinary(relPath: string, data: Uint8Array): Promise<void> {
    const resolved = await this.resolve(relPath);
    await mkdir(path.dirname(resolved.absolute), { recursive: true });
    await writeFileAtomic(resolved.absolute, data);
  }

  async mkdir(relPath: string): Promise<void> {
    const resolved = await this.resolve(relPath);
    await mkdir(resolved.absolute, { recursive: true });
  }

  async list(relPath = ''): Promise<EntryInfo[]> {
    const resolved = await this.resolve(relPath);
    const entries = await readdir(resolved.absolute, { withFileTypes: true });
    const visible = entries.filter((entry) => !entry.name.startsWith('.'));
    const result: EntryInfo[] = [];
    for (const entry of visible) {
      const absolute = path.join(resolved.absolute, entry.name);
      const info = await stat(absolute);
      result.push({
        path: toVaultRelative(this.root, absolute),
        kind: entry.isDirectory() ? 'directory' : 'file',
        size: info.size,
        mtimeMs: info.mtimeMs,
      });
    }
    return result.sort((a, b) => a.path.localeCompare(b.path));
  }
}
