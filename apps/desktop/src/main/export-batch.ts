/**
 * 批量导出（EXP-02）。
 *
 * 与 `runExport` 的区别：
 * - `runExport` 返回**一个**文件（base64 或保存路径），适合「导出当前这篇」；
 * - 批量导出必然产出**多个**文件，只能落到一个目录里，并把「哪些成功、哪些失败」
 *   逐条报回界面。
 *
 * 为什么要独立文件而不是给 `runExport` 加分支：批量的流程（逐篇循环、单篇失败不
 * 中断、目录去重）和单篇差得远，混在一起会让 `runExport` 变成两个函数硬拼。
 */

import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { exportNotes, type ExportFormat } from '@zznote/exporters';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { htmlToPdf } from './export-pdf';
import { activeVault } from './vault-service';

/** 批量导出参数。 */
export interface BatchExportInput {
  format: ExportFormat | 'pdf';
  paths: string[];
  targetDir: string;
  convertWikiLinks?: boolean;
  inlineImages?: boolean;
}

/** 批量导出结果。 */
export interface BatchExportResponse {
  wrote: { path: string; bytes: number }[];
  failed: { path: string; error: string }[];
  cancelled: boolean;
}

/**
 * 目标目录里同名文件的去重（`a.docx` → `a (1).docx`）。
 *
 * `taken` 只覆盖**本次批量**内的重名；还要查磁盘上是否已有同名文件——
 * 否则第二次批量导出会静默覆盖上一次的产物，而用户看到的报告是「全部成功」
 * （E2E 抓到过）。
 */
async function uniquePath(dir: string, fileName: string, taken: Set<string>): Promise<string> {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);

  let candidate = path.join(dir, fileName);
  let index = 1;
  // 两个条件：本批已占用，或磁盘上已存在。
  while (taken.has(candidate) || (await exists(candidate))) {
    candidate = path.join(dir, `${base} (${index})${ext}`);
    index += 1;
  }
  taken.add(candidate);
  return candidate;
}

/** 文件是否存在（不区分「没权限」与「不存在」，都当作可写）。 */
async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 逐篇导出到目标目录。
 *
 * **单篇失败不中断整批**：批量导出的价值是「一次处理几十篇」，
 * 因为第 3 篇的图片坏了就把剩下 27 篇放弃，用户还得自己找是哪篇。
 * 失败的逐条写进 `failed`，界面能把它们单独列出来。
 */
export async function runBatchExport(input: BatchExportInput): Promise<BatchExportResponse> {
  const vault = activeVault();
  if (!vault) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  }
  if (input.paths.length === 0) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '没有选择要导出的笔记');
  }

  await mkdir(input.targetDir, { recursive: true });

  const response: BatchExportResponse = { wrote: [], failed: [], cancelled: false };
  const taken = new Set<string>();

  for (const relPath of input.paths) {
    try {
      const { content } = await vault.read(relPath);
      const result = exportNotes({
        format: input.format === 'pdf' ? 'html' : input.format,
        notes: [{ path: relPath, content }],
        // 单篇导出也带附件：Word/HTML 的图片要靠它内联。
        attachments: await readAttachments(vault, relPath, content),
        links: { convertWikiLinks: input.convertWikiLinks ?? true, keepAlias: true },
      });

      // PDF 要再过一遍 Chromium 排版；其余格式的字节已经是成品。
      const bytes =
        input.format === 'pdf'
          ? await htmlToPdf(new TextDecoder().decode(result.data))
          : result.data;

      const fileName = input.format === 'pdf' ? `${baseName(relPath)}.pdf` : result.fileName;
      const target = await uniquePath(input.targetDir, fileName, taken);
      await writeFile(target, bytes);

      response.wrote.push({ path: target, bytes: bytes.byteLength });
    } catch (caught) {
      response.failed.push({
        path: relPath,
        error: caught instanceof Error ? caught.message : String(caught),
      });
    }
  }

  return response;
}

/** 路径 → 主名（去目录与扩展名）。 */
function baseName(relPath: string): string {
  return (relPath.split('/').pop() ?? relPath).replace(/\.(md|markdown)$/i, '');
}

/**
 * 读一篇笔记引用到的附件。
 *
 * 与 `runExport` 的 `collectAttachments` 逻辑相同，但只处理一篇——
 * 批量的循环在外面，这里保持「一篇一个单元」，失败边界才清楚。
 */
async function readAttachments(
  vault: NonNullable<ReturnType<typeof activeVault>>,
  relPath: string,
  content: string,
): Promise<{ path: string; data: Uint8Array }[]> {
  const noteDir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
  const referenced = new Set<string>();

  for (const match of content.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) {
    const raw = (match[1] ?? '').split('#')[0] ?? '';
    if (/^(?:https?:|data:)/i.test(raw)) continue;
    const cleaned = raw.split('|')[0]!.replace(/^\.\//, '');
    referenced.add(noteDir === '' ? cleaned : `${noteDir}/${cleaned}`);
  }
  for (const match of content.matchAll(/!\[\[([^\]|#]+)/g)) {
    referenced.add((match[1] ?? '').trim());
  }

  const out: { path: string; data: Uint8Array }[] = [];
  for (const attachment of referenced) {
    try {
      out.push({ path: attachment, data: await vault.readBinary(attachment) });
    } catch {
      // 附件缺失时跳过：不该因为一张图让整篇导出失败。
    }
  }
  return out;
}
