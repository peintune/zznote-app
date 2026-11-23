/**
 * 导出引擎（EXP-01）。
 *
 * 三种格式共用同一条「解析 → 渲染 → 打包」链路，只是最后一步不同：
 * - Markdown zip：每个笔记原样写入，附件一并打包，可选转换链接；
 * - HTML：单文件、样式内联、图片可选 base64 内联；
 * - PDF：由渲染层用 `printToPDF` 从 HTML 生成（见 `apps/desktop/src/main/export-service.ts`）。
 *
 * 之所以在这层统一：三种格式的「链接怎么改写」「附件要不要带」这些问题是一样的，
 * 分开写必然走偏。
 */

import { parseForExport } from './parse';

// 兼容既有调用方（index.ts 与测试都从这里取）。
export { parseForExport } from './parse';
import type {
  ExportAttachment,
  ExportFormat,
  ExportNote,
  ExportRequest,
  ExportResult,
  LinkOptions,
} from './types';

export type {
  ExportAttachment,
  ExportFormat,
  ExportNote,
  ExportRequest,
  ExportResult,
  LinkOptions,
};

import { exportWord } from './docx-export';
import { renderHtmlDocument, type HtmlOptions } from './html';
import { buildZip, normalizePath, type ZipEntry } from './zip';

/** 默认链接策略：导出给外部用时，标准链接比双链更有意义。 */
export const DEFAULT_LINK_OPTIONS: LinkOptions = {
  convertWikiLinks: true,
  keepAlias: true,
};

/**
 * 执行导出。
 *
 * 解析交给内部 `parseForExport`，调用方只提供内容——少一个参数就少一处不一致的可能。
 */
export function exportNotes(request: ExportRequest): ExportResult {
  const now = request.now ?? new Date();
  const warnings: string[] = [];

  if (request.notes.length === 0) {
    throw new Error('没有可导出的笔记');
  }

  if (request.format === 'html') {
    return exportSingleHtml(request);
  }

  if (request.format === 'docx') {
    return exportWord(request, now, warnings);
  }

  return exportMarkdownZip(request, now, warnings);
}

/** Markdown zip。 */
function exportMarkdownZip(request: ExportRequest, now: Date, warnings: string[]): ExportResult {
  const links = request.links ?? DEFAULT_LINK_OPTIONS;
  const entries: ZipEntry[] = [];
  let rewrittenLinks = 0;

  for (const note of request.notes) {
    let content = note.content;

    if (links.convertWikiLinks) {
      const result = convertWikiLinks(content, links.keepAlias);
      content = result.content;
      rewrittenLinks += result.count;
    }

    entries.push({
      path: normalizePath(note.path),
      data: new TextEncoder().encode(content),
      mtime: now,
    });
  }

  for (const attachment of request.attachments ?? []) {
    entries.push({
      path: normalizePath(attachment.path),
      data: attachment.data,
      mtime: now,
    });
  }

  // 空附件但笔记引用了图片时提示——用户可能以为图片也导出了。
  if ((request.attachments ?? []).length === 0) {
    const hasImage = request.notes.some((note) => /!\[[^\]]*\]\([^)]+\)/.test(note.content));
    if (hasImage) {
      warnings.push('笔记里有图片引用，但没有传入附件：导出的 zip 里这些图片会缺失');
    }
  }

  const name =
    request.notes.length === 1
      ? `${stripExtension(request.notes[0]!.path.split('/').pop() ?? '笔记')}.md.zip`
      : `笔记导出-${stamp(now)}.zip`;

  return {
    fileName: name,
    mime: 'application/zip',
    data: buildZip(entries),
    stats: {
      notes: request.notes.length,
      attachments: (request.attachments ?? []).length,
      inlinedImages: 0,
      rewrittenLinks,
    },
    warnings,
  };
}

/** 单文件 HTML。 */
function exportSingleHtml(request: ExportRequest): ExportResult {
  const links = request.links ?? DEFAULT_LINK_OPTIONS;
  const attachmentMap = new Map<string, Uint8Array>();
  for (const attachment of request.attachments ?? []) {
    attachmentMap.set(normalizePath(attachment.path), attachment.data);
  }

  let inlinedImages = 0;
  let rewrittenLinks = 0;

  const sections: string[] = [];

  for (const note of request.notes) {
    let content = note.content;
    if (links.convertWikiLinks) {
      const result = convertWikiLinks(content, links.keepAlias);
      content = result.content;
      rewrittenLinks += result.count;
    }

    // 图片的相对路径要以**笔记所在目录**为基准：
    // `导出测试/x.md` 里的 `![图](p.png)` 指 `导出测试/p.png`。
    // 每篇笔记各自构造 options，因为基准目录不同。
    const noteDir = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '';
    const options: HtmlOptions = {
      title: deriveTitle(request.notes),
      safe: request.safeHtml,
      flattenWikiLinks: true,
      resolveImage: (src) => {
        // 远程图片保持原样（导出后可能还能看）。
        if (/^(?:https?:|data:)/i.test(src)) return null;
        const key = joinDir(noteDir, src);
        const data = attachmentMap.get(key);
        if (!data) return null;
        inlinedImages += 1;
        return `data:${guessMime(key)};base64,${toBase64(data)}`;
      },
    };

    const rendered = renderHtmlDocument(parseForExport(content), options);
    // 多篇笔记拼成一个 HTML 时，用 h1 分隔；单篇不额外加。
    sections.push(
      request.notes.length > 1
        ? `<h1>${escapeText(deriveNoteTitle(note))}</h1>\n${bodyOf(rendered.html)}`
        : bodyOf(rendered.html),
    );
  }

  const head = renderHtmlDocument(
    { children: [] },
    { title: deriveTitle(request.notes), safe: request.safeHtml },
  ).html;
  const html = head.replace(
    '<article class="zznote">\n\n</article>',
    `<article class="zznote">\n${sections.join('\n<hr>\n')}\n</article>`,
  );

  const name = `${stripExtension(request.notes[0]!.path.split('/').pop() ?? '笔记')}.html`;

  return {
    fileName: name,
    mime: 'text/html',
    data: new TextEncoder().encode(html),
    stats: {
      notes: request.notes.length,
      attachments: (request.attachments ?? []).length,
      inlinedImages,
      rewrittenLinks,
    },
    warnings: [],
  };
}

/**
 * 把 `[[目标]]` / `[[目标|别名]]` / `[[目标#锚点]]` 转成标准 Markdown 链接。
 *
 * 不处理 `![[嵌入]]`：那是图片/笔记嵌入，转成 `![](目标)` 在 zip 里通常是对的，
 * 但本卡不猜用户的附件布局，遇到就原样保留并在报告里说明（见 ADR）。
 */
export function convertWikiLinks(
  markdown: string,
  keepAlias: boolean,
): { content: string; count: number } {
  let count = 0;

  // 跳过代码块与行内代码：里面的 `[[...]]` 是字面量。
  const segments = splitByCode(markdown);

  const converted = segments
    .map((segment) => {
      if (segment.isCode) return segment.text;

      return segment.text.replace(
        /(!?)\[\[([^\]|#]+)(#[^\]|]+)?(?:\|([^\]]+))?\]\]/g,
        (whole, bang: string, target: string, anchor?: string, alias?: string) => {
          // 嵌入（`![[x]]`）保留原样，理由见函数注释。
          if (bang === '!') return whole;
          count += 1;

          const cleanTarget = target.trim();
          const href = `${cleanTarget}${anchor ?? ''}.md`;
          const label = keepAlias && alias ? alias.trim() : `${cleanTarget}${anchor ?? ''}`;
          return `[${label}](${encodeURI(href)})`;
        },
      );
    })
    .join('');

  return { content: converted, count };
}

/** 把文本切成「代码段 / 非代码段」，用于跳过代码块里的字面量。 */
export function splitByCode(markdown: string): { text: string; isCode: boolean }[] {
  const out: { text: string; isCode: boolean }[] = [];
  // 围栏代码块 与 行内代码，按出现顺序交替切分。
  const pattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;
  let cursor = 0;

  for (const match of markdown.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) out.push({ text: markdown.slice(cursor, start), isCode: false });
    out.push({ text: match[0], isCode: true });
    cursor = start + match[0].length;
  }

  if (cursor < markdown.length) out.push({ text: markdown.slice(cursor), isCode: false });
  return out;
}

/** 把相对路径拼到目录下（`../` 一律不处理越界，只做词法规整）。 */
function joinDir(dir: string, relPath: string): string {
  const clean = relPath.replace(/^\.\//, '');
  if (dir === '' || /^[a-zA-Z]+:/.test(clean)) return normalizePath(clean);

  const stack = dir.split('/');
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return normalizePath(clean);
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join('/');
}

/** 取 HTML 文档 `<article>` 里的正文。 */
function bodyOf(html: string): string {
  const match = /<article class="zznote">\n?([\s\S]*?)\n?<\/article>/.exec(html);
  return (match?.[1] ?? html).trim();
}

/** 从笔记路径推标题（文件名去扩展名）。 */
function deriveNoteTitle(note: ExportNote): string {
  return stripExtension(note.path.split('/').pop() ?? note.path);
}

/** 多篇时用第一篇标题；单篇直接用。 */
function deriveTitle(notes: readonly ExportNote[]): string {
  return notes.length === 1 ? deriveNoteTitle(notes[0]!) : '笔记导出';
}

function stripExtension(name: string): string {
  return name.replace(/\.(md|markdown)$/i, '');
}

function stamp(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('');
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 按扩展名猜 MIME（内联图片用）。 */
export function guessMime(path: string): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
  };
  return map[ext] ?? 'application/octet-stream';
}

/**
 * Uint8Array → base64。
 *
 * 用 `Buffer` 而不是 `btoa`：`exporters` 是纯 Node 包（主进程与测试用），
 * `btoa` 在旧版 Node 里不存在；`Buffer.from` 还避免了大数组展开调用的参数上限。
 */
export function toBase64(data: Uint8Array): string {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64');
}
