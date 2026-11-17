/**
 * 文件类型判定与正文抽取（IDX-01 / IDX-02）。
 *
 * 从 `indexer.ts` 抽出来：
 * 1. `indexer.ts` 已接近 400 行上限；
 * 2. 这两件事与「索引流程」正交——前者是纯映射，后者是纯 IO + 解析，
 *    单独放一个文件后可以直接对着扩展名表 review。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { extractByExtension, parseTags } from '@zznote/core';

import { extractPdfText } from './pdf-text';

const MD_EXTS = new Set(['.md', '.markdown']);
const HTML_EXTS = new Set(['.html', '.htm']);
const CODE_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.jsx',
  '.py',
  '.rs',
  '.go',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.cs',
  '.rb',
  '.sh',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.css',
  '.scss',
  '.sql',
  '.vue',
  '.xml',
  '.csv',
  '.txt',
]);
const BINARY_KINDS: Record<string, string> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.xlsx': 'xlsx',
  '.pptx': 'pptx',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.heic': 'image',
  '.svg': 'image',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.m4a': 'audio',
  '.mp4': 'video',
  '.mov': 'video',
  '.webm': 'video',
};

/** 文件名/后缀到 files.kind 的映射；文本类会被切块，其余只索引文件名。 */
export function kindOf(relPath: string): string {
  const ext = path.posix.extname(relPath).toLowerCase();
  if (MD_EXTS.has(ext)) return 'md';
  if (HTML_EXTS.has(ext)) return 'html';
  if (CODE_EXTS.has(ext)) return ext === '.txt' || ext === '.csv' ? 'text' : 'code';
  return BINARY_KINDS[ext] ?? 'other';
}

/** PDF 单独走 `pdf-text.ts`（异步、有大小与超时护栏），不与 Office 混在一起。 */
export function isPdfKind(kind: string): boolean {
  return kind === 'pdf';
}

/** 需要做正文抽取的 Office 类型。 */
export function isOfficeKind(kind: string): boolean {
  return kind === 'docx' || kind === 'xlsx' || kind === 'pptx';
}

/**
 * 抽 Office 文档的正文。
 *
 * 失败返回空串而不是抛错：损坏的 Office 文件不该让整个索引失败，
 * 它的文件名仍然会被索引（这是 `extractText` 降级的语义）。
 */
export async function extractOfficeText(absolute: string, kind: string): Promise<string> {
  try {
    const bytes = await readFile(absolute);
    return extractByExtension(kind, new Uint8Array(bytes)).text;
  } catch {
    return '';
  }
}

export function isTextKind(kind: string): boolean {
  return kind === 'md' || kind === 'html' || kind === 'text' || kind === 'code';
}

/**
 * 一个文件该进 `tags` 表的标签（IDX-03）。
 *
 * **只有 Markdown 笔记才有标签。** `#标签` 是笔记里的写法；在代码和网页里
 * `#` 是别的东西：C 的 `#include`、CSS 的 `#searchInput`、URL 的锚点。
 * 此前所有文本类文件都抽标签，实测一个 24.6 万文件的库里 13.0 万条标签记录
 * 来自代码，另一个库的 303 个标签全部是 HTML 里的 CSS id（`s0`、`nav-dots`），
 * 标签面板因此成了一堵看不懂的墙。
 *
 * frontmatter 的 `tags:` 也只对 md 认：那是笔记的元数据约定，
 * 别的文件里恰好出现同名字段不代表用户给它打了标签。
 */
export function tagsFor(kind: string, body: string, frontmatterTags: string[]): string[] {
  if (kind !== 'md') return [];
  return parseTags(body, frontmatterTags).map((tag) => tag.tag);
}

/**
 * 一个文件里**可索引的文本**，以及原始文本（解析 frontmatter 用）。
 *
 * 三种来源，互斥：
 * - 文本类（md/html/text/code）：读文件本身；
 * - Office（docx/xlsx/pptx）：自研 OOXML 解析（IDX-02）；
 * - PDF：`unpdf`，带大小与超时护栏（AI-13）。
 * 其余（图片、音视频、其他）没有正文，只索引文件名。
 *
 * `content` 与 `indexedText` 分开返回：frontmatter 只在文本类里有意义，
 * 而 Office/PDF 的 `indexedText` 是抽出来的，不能拿去解析 frontmatter。
 */
export async function readIndexable(
  absolute: string,
  kind: string,
): Promise<{ content: string; indexedText: string }> {
  const content = isTextKind(kind) ? await readFile(absolute, 'utf8') : '';
  let extracted = '';
  if (isOfficeKind(kind)) extracted = await extractOfficeText(absolute, kind);
  else if (isPdfKind(kind)) extracted = (await extractPdfText(absolute)).text;
  return { content, indexedText: extracted !== '' ? extracted : content };
}
