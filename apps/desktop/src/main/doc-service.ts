/**
 * 文档解析服务（PV-03）。
 *
 * docx/xlsx/pptx 是二进制 zip，renderer 拿不到也能解析——解析代码在 `@zznote/preview`
 * （纯 Node，`node:zlib` 解压）。主进程只负责「读字节 → 解析 → 返回结构」。
 *
 * 为什么不在 renderer 解析：renderer 没有 fs，只能靠 IPC 把整个文件传过去；
 * 传字节再让 renderer 解压等于把「大块二进制穿过 IPC」的成本付一遍，而解析本身
 * 是 CPU 密集的，放主进程至少不算错（真要优化应搬 worker，见 ADR 遗留）。
 */

import { stat } from 'node:fs/promises';
import { nativeImage } from 'electron';
import { extractByExtension, extractPptx } from '@zznote/preview';
import { ZZ_ERROR_CODES, ZzError, type IpcOutput } from '@zznote/shared';

import { activeVault } from './vault-service';

/** 解析结果（与 IPC 契约一致）。 */
export type DocContent = IpcOutput<'vault.readDoc'>;

/** 支持的扩展名。 */
const SUPPORTED = new Set(['docx', 'xlsx']);

async function presentationThumbnail(
  file: string,
  embedded?: Uint8Array,
): Promise<string | undefined> {
  let image = embedded && nativeImage.createFromBuffer(Buffer.from(embedded));
  if (
    (!image || image.isEmpty()) &&
    (process.platform === 'darwin' || process.platform === 'win32')
  ) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      image = await Promise.race([
        nativeImage.createThumbnailFromPath(file, { width: 960, height: 540 }),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), 4000);
        }),
      ]).catch(() => undefined);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!image || image.isEmpty()) return undefined;
  const { width, height } = image.getSize();
  if (width > 960 || height > 680) {
    const scale = Math.min(960 / width, 680 / height);
    image = image.resize({ width: Math.max(1, Math.round(width * scale)) });
  }
  const bytes = image.toPNG({ scaleFactor: 1 });
  return bytes.length <= 1_500_000 ? bytes.toString('base64') : undefined;
}

/** 读并解析文档。 */
export async function readDoc(relPath: string): Promise<DocContent> {
  const vault = activeVault();
  if (!vault) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  }

  const extension = (relPath.split('.').pop() ?? '').toLowerCase();
  if (extension === 'ppt' || extension === 'pptx') {
    const file = await vault.resolve(relPath);
    const info = await stat(file.absolute);
    if (!info.isFile()) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '演示文稿不存在');
    if (info.size > 50 * 1024 * 1024) return { kind: extension, text: '', blocks: 0, warnings: [] };
    let extracted: ReturnType<typeof extractPptx> | undefined;
    if (extension === 'pptx') {
      const data = await vault.readBinary(relPath);
      try {
        extracted = extractPptx(data);
      } catch {
        // Office thumbnail providers may still show a preview when text extraction fails.
      }
    }
    const thumbnail = await presentationThumbnail(file.absolute, extracted?.thumbnail);
    return {
      kind: extension,
      text: extracted?.text ?? '',
      blocks: extracted?.blocks ?? 0,
      warnings: extracted?.warnings ?? [],
      slides: extracted?.slides,
      thumbnail,
    };
  }
  if (!SUPPORTED.has(extension)) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, `不支持解析 .${extension} 文件`);
  }

  const data = await vault.readBinary(relPath);
  const extracted = extractByExtension(extension, data);

  const base: DocContent = {
    kind: extension as DocContent['kind'],
    text: extracted.text,
    blocks: extracted.blocks,
    warnings: extracted.warnings,
  };

  // 按类型补上结构化载荷。用 `in` 判断而不是重新解析：
  // `extractByExtension` 返回的对象在运行时本来就带这些字段。
  const detailed = extracted as unknown as Record<string, unknown>;
  if (Array.isArray(detailed['paragraphs'])) {
    base.paragraphs = detailed['paragraphs'] as DocContent['paragraphs'];
  }
  if (Array.isArray(detailed['sheets'])) {
    base.sheets = detailed['sheets'] as DocContent['sheets'];
  }
  return base;
}
