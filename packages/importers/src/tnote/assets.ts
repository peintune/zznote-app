/**
 * `.tnote` 图片附件的解析（IMP-03）。
 *
 * 手册 03：「图片如果是 OSS 地址，就下载到附件目录，下载失败的保留原链接。」
 * 旧库里的图片 `src` 实际有四种，处理方式各不相同：
 *
 * | 形式 | 处理 | 理由 |
 * |---|---|---|
 * | `data:image/png;base64,…` | 解码落盘 | 旧版「拖入图片」走的是 base64 内联（`allowBase64:true`），这些字节是**唯一副本**，丢掉就永久丢失 |
 * | `file:///…` | 按文件名在源目录里找同名文件 | 旧机器绝对路径已失效，但旧版把附件和笔记放一起，同名文件通常还在 |
 * | `https://…` | 下载；失败保留原链接 | OSS 直链可能还活着 |
 * | `相对路径` | 按源目录解析后复制 | 用户手工贴的 |
 *
 * 关键取舍：**下载失败不是错误**。整篇笔记因为一张图挂掉，用户会以为迁移失败；
 * 保留原始 URL 至少内容还在（图可能打不开，但链接是线索）。
 */

import { createHash } from 'node:crypto';

import type { ResolvedAsset, TnoteAssetRef } from './types';

/** 下载函数：注入以便测试不联网。返回 `null` 表示拿不到。 */
export type AssetFetcher = (url: string) => Promise<Uint8Array | null>;

/** 单张图片的大小上限：超过就不搬（多半是被误当图片的文件）。 */
const MAX_ASSET_BYTES = 30 * 1024 * 1024;

/** 扩展名 → MIME 的逆映射，用于给 `data:` 之外来源补扩展名。 */
const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'image/x-icon': '.ico',
  'video/mp4': '.mp4',
  'audio/mpeg': '.mp3',
};

/**
 * 把一条图片引用解析成可落盘的字节。
 *
 * `readLocal` 收相对路径，返回字节或 `null`（源目录里没有这个文件）。
 */
export async function resolveAsset(
  ref: TnoteAssetRef,
  readLocal: (relPath: string) => Promise<Uint8Array | null>,
  fetcher: AssetFetcher | null,
): Promise<ResolvedAsset | null> {
  const src = ref.src.trim();
  if (src === '') return null;

  const dataUrl = parseDataUrl(src);
  if (dataUrl) return dataUrl;

  // 旧机器绝对路径：`file:///Users/a/b/pic.png` → `pic.png`，到源目录里找同名文件。
  if (/^file:\/\//i.test(src)) {
    const name = decodeURIComponent(src.split('/').pop() ?? '');
    if (name === '') return null;
    const found = await readLocal(name);
    return found ? { bytes: found, ext: extOf(name) } : null;
  }

  if (/^https?:\/\//i.test(src)) {
    if (!fetcher) return null;
    const bytes = await fetcher(src).catch(() => null);
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_ASSET_BYTES) return null;
    return { bytes, ext: extOf(new URL(src).pathname) };
  }

  // 相对路径（可能带 `./`）。去掉查询串，避免 `a.png?x=1` 找不到文件。
  const clean = src.split(/[?#]/)[0] ?? src;
  const found = await readLocal(clean.replace(/^\.\//, ''));
  return found ? { bytes: found, ext: extOf(clean) } : null;
}

/**
 * 解码 `data:` URL。
 *
 * 只认 `;base64,` 形式：旧版用 `FileReader.readAsDataURL` 生成的就是这种。
 * 非 base64 的 `data:`（`data:text/plain,hello`）在图片场景不存在，忽略。
 */
export function parseDataUrl(src: string): ResolvedAsset | null {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(src);
  if (!match) return null;
  if (!match[2]) return null;

  const mime = (match[1] ?? 'application/octet-stream').toLowerCase();
  const payload = match[3] ?? '';
  // base64 里可能有换行（旧版某些路径会插入），解码前清掉。
  const cleaned = payload.replace(/\s+/g, '');
  let bytes: Buffer;
  try {
    bytes = Buffer.from(cleaned, 'base64');
  } catch {
    return null;
  }
  if (bytes.byteLength === 0) return null;

  return { bytes: new Uint8Array(bytes), ext: EXT_BY_MIME[mime] ?? '.bin' };
}

/** 从路径取扩展名；没有就按字节嗅探。 */
export function extOf(pathOrUrl: string): string {
  const match = /\.([a-z0-9]{1,5})$/i.exec(pathOrUrl);
  if (match) {
    const ext = match[1]!.toLowerCase();
    // 排除把域名后缀当扩展名的情况（`a.com/x` 里的 `.com`）。
    if (!['com', 'org', 'net', 'cn', 'io'].includes(ext)) return `.${ext}`;
  }
  return '.png';
}

/**
 * 附件在笔记库里的目标文件名。
 *
 * 用「笔记名-序号-短哈希」而不是原始文件名：同一篇旧笔记里的图片经常都叫
 * `image.png`（粘贴产生的名字），按原名会让几十张图互相覆盖。
 * 短哈希取 `src` 的摘要，保证同一篇笔记重复渲染时名字稳定。
 */
export function assetFileName(noteBase: string, ref: TnoteAssetRef, ext: string): string {
  const digest = createHash('sha256').update(ref.src).digest('hex').slice(0, 8);
  const safeNote = noteBase.replace(/[<>:"|?*\\/]/g, '-').slice(0, 60) || 'note';
  return `${safeNote}-${String(ref.index + 1).padStart(2, '0')}-${digest}${ext}`;
}
