import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { Vault } from '@zznote/core';
import { extractPdfText } from '@zznote/index';
import { extractByExtension } from '@zznote/preview';
import { publicPageText } from '@zznote/importers';
import { plainNoteExcerpt } from '@zznote/shared';
import { resolveAgentPath } from './agent-actions';

export async function readAgentDocument(
  vault: Vault,
  file: string,
  offset: number,
  signal: AbortSignal,
) {
  const resolved = await resolveAgentPath(vault, file);
  const stat = await lstat(resolved.absolute);
  const extension = path.posix.extname(file).toLowerCase().slice(1);
  const limitMiB = extension === 'pptx' ? 50 : 20;
  if (!stat.isFile() || stat.size > limitMiB * 1024 * 1024)
    return { error: `只能读取不超过 ${limitMiB} MiB 的普通文档。` };
  let text;
  if (extension === 'pdf') text = (await extractPdfText(resolved.absolute)).text;
  else if (['docx', 'xlsx', 'pptx'].includes(extension))
    text = extractByExtension(extension, await vault.readBinary(file)).text;
  else if (extension === 'html' || extension === 'htm') {
    text = publicPageText(new TextDecoder().decode(await vault.readBinary(file)), 100_000).text;
  } else if (['md', 'markdown', 'txt', 'csv', 'json'].includes(extension))
    text = new TextDecoder().decode(await vault.readBinary(file));
  else return { error: '可读取文本、Markdown、PDF 和 Office 文档。' };
  if (['md', 'markdown', 'txt'].includes(extension)) text = plainNoteExcerpt(text);
  signal.throwIfAborted();
  const content = text.slice(offset, offset + 4500);
  return {
    file,
    offset,
    content,
    nextOffset: offset + content.length < text.length ? offset + content.length : null,
  };
}
