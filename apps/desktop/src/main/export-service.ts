/**
 * 导出服务（EXP-01）。
 *
 * 职责：
 * 1. 从笔记库读笔记与附件（读的是**磁盘真实内容**，不是编辑器里的未保存状态——
 *    导出前应先保存，界面上会提示）；
 * 2. 调 `@zznote/exporters` 生成字节流；
 * 3. 落盘到用户选的位置（或返回 base64 让 renderer 触发下载）。
 *
 * 为什么落盘放主进程：renderer 的 `<a download>` 只能存到默认下载目录，
 * 用户想「导出到桌面这个文件夹」就得走 `dialog.showSaveDialog`。
 */

import { writeFile } from 'node:fs/promises';

import {
  exportNotes,
  type ExportFormat,
  type ExportNote,
  type ExportRequest,
  type LinkOptions,
} from '@zznote/exporters';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { htmlToPdf } from './export-pdf';
import { activeVault } from './vault-service';

/** 导出入参。 */
export interface ExportInput {
  /** `pdf` 走「先渲染 HTML 再 printToPDF」，其余走 `@zznote/exporters`。 */
  format: ExportFormat | 'pdf';
  /** 要导出的笔记（笔记库内相对路径）。 */
  paths: string[];
  /** 是否把 `[[双链]]` 转成标准 Markdown 链接。 */
  convertWikiLinks?: boolean;
  /** 内联图片（仅 HTML 有意义）。 */
  inlineImages?: boolean;
  /** 保存路径；不传则只返回 base64（由 renderer 触发下载）。 */
  savePath?: string;
}

/** 导出结果（回给界面）。 */
export interface ExportResponse {
  fileName: string;
  mime: string;
  /** 字节数，用于提示「已导出 xx MB」。 */
  bytes: number;
  /** 实际保存路径；未落盘时为 `null`。 */
  savedPath: string | null;
  /** 未落盘时的内容（base64），供 renderer 用 Blob 下载。 */
  dataBase64: string | null;
  stats: { notes: number; attachments: number; inlinedImages: number; rewrittenLinks: number };
  warnings: string[];
}

/** 执行导出。 */
export async function runExport(input: ExportInput): Promise<ExportResponse> {
  const vault = activeVault();
  if (!vault) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  }
  if (input.paths.length === 0) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '没有选择要导出的笔记');
  }

  const notes: ExportNote[] = [];
  for (const path of input.paths) {
    const { content } = await vault.read(path);
    notes.push({ path, content });
  }

  const links: LinkOptions = {
    convertWikiLinks: input.convertWikiLinks ?? true,
    keepAlias: true,
  };

  // `inlineImages === false` 只影响 HTML 的内联，zip 仍要带上附件——
  // 否则导出的 Markdown 里图片全是断链。
  const attachments = await collectAttachments(vault, notes);

  // PDF：先渲染 HTML，再交给 Chromium 排版。共享同一份 HTML 渲染器，
  // 保证「导出的 HTML」与「导出的 PDF」看起来是同一个东西。
  if (input.format === 'pdf') {
    const htmlResult = exportNotes({
      format: 'html',
      notes,
      attachments,
      links,
    });
    const html = new TextDecoder().decode(htmlResult.data);
    const pdf = await htmlToPdf(html);

    if (input.savePath) {
      await writeFile(input.savePath, pdf);
    }
    return {
      fileName: pdfFileName(notes),
      mime: 'application/pdf',
      bytes: pdf.byteLength,
      savedPath: input.savePath ?? null,
      dataBase64: input.savePath ? null : Buffer.from(pdf).toString('base64'),
      stats: htmlResult.stats,
      warnings: htmlResult.warnings,
    };
  }

  const request: ExportRequest = {
    format: input.format,
    notes,
    attachments,
    links,
  };

  const result = exportNotes(request);

  if (input.savePath) {
    await writeFile(input.savePath, result.data);
    return {
      fileName: result.fileName,
      mime: result.mime,
      bytes: result.data.byteLength,
      savedPath: input.savePath,
      dataBase64: null,
      stats: result.stats,
      warnings: result.warnings,
    };
  }

  return {
    fileName: result.fileName,
    mime: result.mime,
    bytes: result.data.byteLength,
    savedPath: null,
    dataBase64: Buffer.from(result.data).toString('base64'),
    stats: result.stats,
    warnings: result.warnings,
  };
}

/** PDF 文件名：单篇用笔记名，多篇用日期。 */
function pdfFileName(notes: readonly ExportNote[]): string {
  if (notes.length === 1) {
    const base = (notes[0]!.path.split('/').pop() ?? '笔记').replace(/\.(md|markdown)$/i, '');
    return `${base}.pdf`;
  }
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('');
  return `笔记导出-${stamp}.pdf`;
}

/**
 * 收集笔记引用到的附件。
 *
 * 只收「笔记里真的引用到」的附件，而不是把整个库的附件都打进去：
 * 后者会让导出体积失控（一个图片库可能几百 MB），且绝大多数文件用不到。
 *
 * **相对路径要以笔记所在目录为基准解析**：`笔记/导出测试/x.md` 里的 `![图](p.png)`
 * 指的是 `笔记/导出测试/p.png`，而不是库根的 `p.png`。这一点搞错的话，
 * 导出的包里附件会缺失，而笔记里看起来一切正常。
 *
 * 读不到的附件跳过：不该因为一张图缺失就整个导出失败。
 */
async function collectAttachments(
  vault: NonNullable<ReturnType<typeof activeVault>>,
  notes: readonly ExportNote[],
): Promise<{ path: string; data: Uint8Array }[]> {
  const referenced = new Set<string>();

  for (const note of notes) {
    const noteDir = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '';

    for (const match of note.content.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) {
      const raw = (match[1] ?? '').split('#')[0] ?? '';
      if (/^(?:https?:|data:)/i.test(raw)) continue;
      // 去掉 `|宽度` 后缀。
      const cleaned = raw.split('|')[0]!.replace(/^\.\//, '');
      const resolved = resolveRelative(noteDir, cleaned);
      if (resolved) referenced.add(resolved);
    }
    // Obsidian 的 `![[图片.png]]` 嵌入：这类路径按库根解析（Obsidian 的约定）。
    for (const match of note.content.matchAll(/!\[\[([^\]|#]+)/g)) {
      referenced.add((match[1] ?? '').trim());
    }
  }

  const out: { path: string; data: Uint8Array }[] = [];
  for (const path of referenced) {
    try {
      out.push({ path, data: await vault.readBinary(path) });
    } catch {
      // 附件不存在（或被删了）时跳过。
    }
  }
  return out;
}

/**
 * 以 `baseDir` 为基准解析相对路径，返回笔记库内路径。
 *
 * 越界（`../../etc/passwd`）返回 `null`：导出的附件路径也该受路径守卫约束，
 * 不能因为「只是读」就绕过。
 */
function resolveRelative(baseDir: string, relPath: string): string | null {
  const stack = baseDir === '' ? [] : baseDir.split('/');
  for (const part of relPath.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join('/');
}
