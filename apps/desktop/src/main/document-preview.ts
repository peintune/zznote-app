import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ZZ_ERROR_CODES, ZzError, type IpcOutput } from '@zznote/shared';
import { activeVault } from './vault-service';

const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;
const MAX_PPTX_PREVIEW_BYTES = 192 * 1024 * 1024;
const MAX_QUICK_LOOK_BYTES = 16 * 1024 * 1024;
const QUICK_LOOK_IMAGE = /\bsrc="(Attachment\d+\.(?:png|jpe?g|gif))"/gi;

async function quickLookHtml(html: string): Promise<Uint8Array<ArrayBuffer>> {
  const info = await lstat(html);
  if (!info.isFile() || info.size > MAX_QUICK_LOOK_BYTES) throw new Error();
  let markup = await readFile(html, 'utf8');
  const attachments = new Map<string, number>();
  for (const [, name] of markup.matchAll(QUICK_LOOK_IMAGE)) {
    if (name) attachments.set(name, (attachments.get(name) ?? 0) + 1);
  }
  let remaining = MAX_QUICK_LOOK_BYTES - Buffer.byteLength(markup);
  const images = new Map<string, string>();
  for (const [name, occurrences] of attachments) {
    const attachment = path.join(path.dirname(html), name);
    const entry = await lstat(attachment).catch(() => null);
    if (!entry?.isFile() || (4 * Math.ceil(entry.size / 3) + 32) * occurrences > remaining)
      continue;
    const bytes = await readFile(attachment);
    const extension = path.extname(name).slice(1).toLowerCase();
    const mime = extension === 'jpg' ? 'jpeg' : extension;
    const data = `data:image/${mime};base64,${bytes.toString('base64')}`;
    const cost = data.length * occurrences;
    if (cost > remaining) continue;
    images.set(name, data);
    remaining -= cost;
  }
  markup = markup.replace(QUICK_LOOK_IMAGE, (original, name: string) => {
    const data = images.get(name);
    return data ? `src="${data}"` : original;
  });
  if (Buffer.byteLength(markup) > MAX_QUICK_LOOK_BYTES) throw new Error();
  return new TextEncoder().encode(markup);
}

async function legacyPreview(bytes: Uint8Array): Promise<IpcOutput<'vault.readPreview'>> {
  if (process.platform !== 'darwin') throw new Error('系统暂未提供旧版 PPT 分页预览');
  const folder = await mkdtemp(path.join(tmpdir(), 'zznote-presentation-'));
  try {
    const input = path.join(folder, 'preview.ppt');
    await writeFile(input, bytes, { mode: 0o600 });
    await promisify(execFile)('/usr/bin/qlmanage', ['-p', '-o', folder, input], {
      timeout: 12000,
      maxBuffer: 64 * 1024,
      windowsHide: true,
    });
    const html = path.join(folder, 'preview.ppt.qlpreview', 'Preview.html');
    return { format: 'html', bytes: await quickLookHtml(html) };
  } catch {
    throw new Error('系统未能生成演示文稿的分页预览');
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function readPreview(relPath: string): Promise<IpcOutput<'vault.readPreview'>> {
  const vault = activeVault();
  if (!vault) throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  const extension = path.extname(relPath).toLowerCase();
  if (extension !== '.pdf' && extension !== '.pptx' && extension !== '.ppt')
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '该格式不支持分页预览');
  const target = await vault.resolve(relPath);
  const info = await stat(target.absolute);
  if (!info.isFile()) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '文件不存在');
  const limit = extension === '.pptx' ? MAX_PPTX_PREVIEW_BYTES : MAX_PREVIEW_BYTES;
  if (info.size > limit) throw new Error('文档超过预览大小限制');
  const bytes = await vault.readBinary(relPath);
  if (bytes.length > limit) throw new Error('文档超过预览大小限制');
  if (extension === '.ppt') return legacyPreview(bytes);
  return { format: extension === '.pdf' ? 'pdf' : 'pptx', bytes: new Uint8Array(bytes) };
}
