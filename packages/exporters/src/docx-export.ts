/**
 * Word 导出的入口（EXP-02）。
 *
 * 从 `engine.ts` 抽出来：`engine` 负责「三种格式共用的解析/链接改写/附件策略」，
 * 而 Word 有自己的一整套渲染器（`docx.ts`）。放在一起会把 `engine.ts` 推到上限。
 */

import { markdownToDocx } from './docx';
import type { ExportRequest, ExportResult } from './types';

/** 去掉 Markdown 扩展名（文件名用）。 */
function stripExtension(name: string): string {
  return name.replace(/\.(md|markdown)$/i, '');
}

/**
 * Word（EXP-02）。
 *
 * 每篇笔记产出**一个** .docx（批量导出由调用方循环），而不是把多篇塞进一个文件：
 * 「一篇笔记 = 一个文档」符合用户直觉，也避免章节层级混乱。
 */
export function exportWord(request: ExportRequest, now: Date, warnings: string[]): ExportResult {
  const note = request.notes[0];
  if (!note) throw new Error('没有可导出的笔记');

  const images = new Map<string, { data: Uint8Array; ext: string }>();
  for (const attachment of request.attachments ?? []) {
    const ext = attachment.path.includes('.')
      ? `.${attachment.path.split('.').pop()!.toLowerCase()}`
      : '.png';
    images.set(attachment.path, { data: attachment.data, ext });
    // 也按文件名登记：Markdown 里常写 `![](pic.png)` 而不是完整相对路径。
    const name = attachment.path.split('/').pop() ?? attachment.path;
    if (!images.has(name)) images.set(name, { data: attachment.data, ext });
  }

  const {
    data,
    warnings: inner,
    inlineImages,
  } = markdownToDocx({
    title: stripExtension(note.path.split('/').pop() ?? '笔记'),
    markdown: note.content,
    images,
  });
  warnings.push(...inner);

  return {
    fileName: `${stripExtension(note.path.split('/').pop() ?? '笔记')}.docx`,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    data,
    stats: {
      notes: 1,
      attachments: (request.attachments ?? []).length,
      inlinedImages: inlineImages,
      rewrittenLinks: 0,
    },
    warnings,
  };
}
