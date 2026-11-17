/**
 * 网页剪藏的管线（IMP-05）。
 *
 * 把「一页 HTML」变成「一篇笔记正文」：
 *
 * ```
 * 整页 HTML → 提取正文 → 图片地址转绝对 → 下载图片 → 重写地址 → 转 Markdown
 *          → frontmatter（source / clipped / title）
 * ```
 *
 * ## 本模块不碰网络，也不碰 DOM
 *
 * 抓页面（隐藏 BrowserWindow）与下载图片都由主进程注入：
 * `packages/importers` 必须保持纯 Node（要在 MCP 进程与测试里跑）。
 * 所以这里是「给定 HTML + 给定下载器 → 产出 Markdown」的纯函数组合。
 *
 * ## 图片下载失败不能毁掉整篇
 *
 * 一张图 404 就整篇失败是最糟的体验。失败时**保留原地址**并在报告里计数，
 * 用户能自己决定要不要手动补。
 */

import { convertHtml } from '../html-importer';
import { extractArticle } from './extract';
import { collectImages, rewriteImages, type ClipImage } from './images';

/** 下载器：返回字节与扩展名；失败返回 null。 */
export type ImageFetcher = (url: string) => Promise<{ data: Uint8Array; ext: string } | null>;

/** 剪藏选项。 */
export interface ClipOptions {
  /** 页面 URL（用于把相对路径转绝对、写进 frontmatter）。 */
  url: string;
  /** 图片下载器。不传则跳过下载（图片保留原地址）。 */
  fetchImage?: ImageFetcher;
  /** 剪藏时间（注入便于测试）。 */
  now?: Date;
  /** 正文提取失败时的兜底：直接用整页 HTML 转 Markdown。 */
  fallbackToFullPage?: boolean;
}

/** 剪藏结果。 */
export interface ClipResult {
  /** Markdown 正文（不含 frontmatter）。 */
  markdown: string;
  /** 标题（用于文件名与 `title` 字段）。 */
  title: string;
  /** 下载成功的图片：文件名 → 字节。 */
  attachments: { name: string; data: Uint8Array; sourceUrl: string }[];
  /** 下载失败的图片地址。 */
  failedImages: string[];
  /** 正文提取的置信度（低于 0.3 说明很可能没提到正文）。 */
  confidence: number;
}

/**
 * 剪藏一页。
 *
 * 步骤 5 之前的每一步都是纯逻辑，只有下载图片会走网络（且可注入）。
 */
export async function clipPage(html: string, options: ClipOptions): Promise<ClipResult> {
  const extracted = extractArticle(html);
  const confidence = extracted.confidence;

  // 提取失败（置信度太低且允许兜底）：用整页。宁可多带点导航，
  // 也比「剪出来是空的」好——用户至少能手动删。
  const source =
    extracted.html === '' || (confidence < 0.3 && options.fallbackToFullPage === true)
      ? html
      : extracted.html;

  const images = collectImages(source, options.url);
  const mapping = new Map<string, string>();
  const attachments: ClipResult['attachments'] = [];
  const failedImages: string[] = [];

  if (options.fetchImage) {
    for (const [index, image] of images.entries()) {
      const name = imageFileName(image, index);
      const fetched = await options.fetchImage(image.url).catch(() => null);
      if (!fetched) {
        failedImages.push(image.url);
        continue;
      }
      // 下载回来的真实类型可能与文件名推断不同，以实际扩展名为准。
      const finalName = `${name.base}.${fetched.ext || name.ext}`;
      mapping.set(image.url, finalName);
      attachments.push({ name: finalName, data: fetched.data, sourceUrl: image.url });
    }
  }

  const { html: rewritten, failed } = rewriteImages(source, options.url, mapping);
  // `rewriteImages` 的 failed 包含「没下载」（不是失败），只在真的要下载时才计入。
  if (options.fetchImage && failed > 0) {
    for (const image of images) {
      if (!mapping.has(image.url) && !failedImages.includes(image.url))
        failedImages.push(image.url);
    }
  }

  // `convertHtml` 需要「可用附件集合」：把已下载的图片名传进去，
  // 它才会把 `<img src="clip-01-xxx.png">` 转成相对路径的 Markdown 图片。
  const available = new Set(mapping.values());
  const converted = convertHtml(rewritten, available);
  const markdown = converted.markdown;
  const title =
    extracted.title !== ''
      ? extracted.title
      : converted.title !== ''
        ? converted.title
        : deriveTitle(markdown, options.url);

  return {
    markdown: withFrontmatter(markdown, {
      title,
      url: options.url,
      now: options.now ?? new Date(),
    }),
    title,
    attachments,
    failedImages,
    confidence,
  };
}

/**
 * 图片文件名。
 *
 * 用「序号 + 短哈希」而不是原始文件名：剪藏页面里的图片常叫 `640.png`、
 * `image001.png`，同名会互相覆盖。短哈希取自 URL，保证同一张图永远同名。
 */
export function imageFileName(image: ClipImage, index: number): { base: string; ext: string } {
  return {
    base: `clip-${String(index + 1).padStart(2, '0')}-${shortHash(image.url)}`,
    ext: extFromUrl(image.url),
  };
}

/** 从 URL 猜扩展名（去掉查询串）。 */
export function extFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0] ?? '';
  const match = /\.([a-z0-9]{2,5})$/i.exec(path);
  const ext = match?.[1]?.toLowerCase() ?? '';
  // 公众号图片常无扩展名（`?wx_fmt=jpeg`），那种走 jpg。
  if (ext === '') {
    const wx = /wx_fmt=([a-z]+)/i.exec(url);
    return wx?.[1]?.toLowerCase() ?? 'png';
  }
  return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'].includes(ext) ? ext : 'png';
}

/** 32 位短哈希（FNV-1a，够用且无依赖）。 */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).slice(0, 6).padStart(6, '0');
}

/** 加 frontmatter。手册 03：`source` 记录来源，`clipped` 记录剪藏时间。 */
function withFrontmatter(
  markdown: string,
  meta: { title: string; url: string; now: Date },
): string {
  const date = [
    meta.now.getFullYear(),
    String(meta.now.getMonth() + 1).padStart(2, '0'),
    String(meta.now.getDate()).padStart(2, '0'),
  ].join('-');

  const lines = [
    '---',
    `title: ${yaml(meta.title)}`,
    `source: ${yaml(meta.url)}`,
    `clipped: ${date}`,
    '---',
    '',
  ];
  return `${lines.join('\n')}${markdown}`;
}

/**
 * YAML 值转义。
 *
 * **冒号必须加引号**：`title: 标题: 带冒号` 在 YAML 里是非法/嵌套结构，
 * 解析出来会变成 `{标题: {带冒号: null}}`。同理 `#`（注释）、`-`（列表）、
 * 前后空格、引号本身都要处理。
 */
function yaml(value: string): string {
  if (value === '') return '""';
  // 安全字符：中文、字母数字、空格、点、斜杠、下划线、@。**不含冒号与 #**。
  const safe = /^[\w\u4e00-\u9fff][\w\u4e00-\u9fff\s./@_-]*$/.test(value);
  if (safe && !value.endsWith(' ')) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** 没有标题时从正文首行或 URL 猜。 */
function deriveTitle(markdown: string, url: string): string {
  const heading = /^#{1,2}\s+(.+)$/m.exec(markdown)?.[1]?.trim();
  if (heading) return heading;

  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split('/').filter(Boolean).pop();
    return last ? decodeURIComponent(last) : parsed.hostname;
  } catch {
    return '未命名剪藏';
  }
}
