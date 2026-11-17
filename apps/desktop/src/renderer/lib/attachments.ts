/**
 * 附件管理（ED-03）。
 *
 * 职责：把「用户粘贴/拖入的图片」变成一个**稳定的相对路径**，并写到笔记库的
 * 附件目录。不做渲染，也不改动编辑器——调用方拿到路径后自己插入节点。
 *
 * 目录约定（手册 03 / 04 的图片一节）：
 * - 附件统一放 `附件/`（与笔记同级），按年月分子目录避免单目录上千文件；
 * - 文件名用 `粘贴-20261115-143022-<短哈希>.png`，既有序又不会重名；
 * - Markdown 里写**相对路径**（`附件/2026-11/xxx.png`），笔记移动后仍可用。
 */

import { errorText, unwrap } from '../lib/ipc';

/** 附件根目录（相对笔记库）。 */
export const ATTACHMENT_DIR = '附件';

/** 支持的图片类型。 */
const ALLOWED = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['image/svg+xml', 'svg'],
]);

export interface SavedAttachment {
  /** 笔记库内相对路径，直接写进 Markdown。 */
  relPath: string;
  /** 文件名（不含目录）。 */
  name: string;
  /** 字节数。 */
  size: number;
}

/** 图片类型是否受支持。 */
export function isSupportedImage(mime: string): boolean {
  return ALLOWED.has(mime);
}

/** 取扩展名；不支持的类型返回 null。 */
export function extensionFor(mime: string): string | null {
  return ALLOWED.get(mime) ?? null;
}

/** 当前年月目录，例如 `2026-11`。 */
export function monthDir(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * 生成文件名。
 *
 * 时间戳保证「按创建顺序排列」，短哈希避免同一秒内粘贴两张时撞名
 * （时间戳精确到秒不够用）。
 */
export function attachmentName(mime: string, stamp = new Date(), salt = Math.random()): string {
  const ext = extensionFor(mime) ?? 'bin';
  const iso = [
    stamp.getFullYear(),
    String(stamp.getMonth() + 1).padStart(2, '0'),
    String(stamp.getDate()).padStart(2, '0'),
    '-',
    String(stamp.getHours()).padStart(2, '0'),
    String(stamp.getMinutes()).padStart(2, '0'),
    String(stamp.getSeconds()).padStart(2, '0'),
  ].join('');
  const hash = Math.floor(salt * 0xffff)
    .toString(16)
    .padStart(4, '0');
  return `粘贴-${iso}-${hash}.${ext}`;
}

/** 拼出附件相对路径。 */
export function attachmentPath(name: string, now = new Date()): string {
  return `${ATTACHMENT_DIR}/${monthDir(now)}/${name}`;
}

/**
 * 把 Blob 存成附件。
 *
 * 走 `vault.writeBinary`（base64 over IPC）：图片没有「版本冲突」语义，
 * 但必须是原子写，避免留下半张图。
 */
export async function saveImage(blob: Blob): Promise<SavedAttachment> {
  const mime = blob.type || 'image/png';
  if (!isSupportedImage(mime)) {
    throw new Error(`不支持的图片类型：${mime}`);
  }

  const now = new Date();
  const name = attachmentName(mime, now);
  const relPath = attachmentPath(name, now);
  const buffer = new Uint8Array(await blob.arrayBuffer());
  const base64 = toBase64(buffer);

  const data = await unwrap(window.zz.vault.writeBinary({ relPath, base64 }));
  return { relPath: data.relPath, name, size: data.size };
}

/**
 * 读剪贴板里的图片并保存。
 *
 * 返回 null 表示「剪贴板里没有图片」，调用方应该继续走默认粘贴行为。
 */
export async function saveClipboardImage(event: ClipboardEvent): Promise<SavedAttachment | null> {
  const items = event.clipboardData?.items;
  if (!items) return null;

  for (const item of Array.from(items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (!file) continue;
    return saveImage(file);
  }
  return null;
}

/** Uint8Array → base64。用分块 btoa，避免大图触发 `Maximum call stack`。 */
export function toBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** 包装一层，把异常转成可展示文案。 */
export async function trySaveImage(blob: Blob): Promise<SavedAttachment | null> {
  try {
    return await saveImage(blob);
  } catch (caught) {
    console.error('[image]', errorText(caught));
    return null;
  }
}
