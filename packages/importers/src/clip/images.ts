/**
 * 图片地址归一与懒加载处理（IMP-05）。
 *
 * 网页剪藏最常踩的坑是**图片没下下来**，而原因几乎都是懒加载：
 *
 * | 站点 | 懒加载写法 |
 * |---|---|
 * | 微信公众号 | `<img data-src="https://mmbiz.qpic.cn/...">`，`src` 是 base64 占位图 |
 * | 知乎 /  Medium | `data-original` / `data-actualsrc` |
 * | 通用 | `<img src="placeholder.gif" data-src="real.jpg">` |
 *
 * 如果直接取 `src`，下到的是一堆占位图（1×1 透明像素），剪藏结果里全是空白。
 * 这是所有网页剪藏工具最常见的失败模式。
 */

/** 一个待下载的图片。 */
export interface ClipImage {
  /** 原始 `src`（下载失败时回退用它）。 */
  original: string;
  /** 真实地址（已解析懒加载与相对路径）。 */
  url: string;
  /** alt 文本。 */
  alt: string;
}

/**
 * 懒加载属性的检查顺序。
 *
 * 顺序有意义：`data-src` 在公众号里是真实地址，而 `src` 是占位图；
 * 但有些站点的 `data-src` 反而是缩略图、`data-original` 才是原图。
 * 这里的顺序按「原图优先」排。
 */
const LAZY_ATTRS = ['data-original', 'data-actualsrc', 'data-src', 'data-lazy-src', 'data-url'];

/** 占位图的特征：base64 内联的 1×1 gif/png，或明显的 placeholder 域名。 */
const PLACEHOLDER_PATTERN =
  /^data:image\/(gif|png);base64,R0lGOD|placeholder|blank\.(gif|png)|spacer\.(gif|png)/i;

/**
 * 从一组属性里挑出真实图片地址。
 *
 * 返回 `null` 表示这张图没法用（全是占位图）。
 */
export function pickImageUrl(attrs: Record<string, string>): string | null {
  const src = (attrs['src'] ?? '').trim();

  // 优先看懒加载属性：它们才是原图。
  for (const attr of LAZY_ATTRS) {
    const value = (attrs[attr] ?? '').trim();
    // 有些站点的懒加载属性也是占位图（默认图），要跳过。
    if (value !== '' && !isPlaceholder(value)) return value;
  }

  if (src !== '' && !isPlaceholder(src)) return src;
  return null;
}

/** 是否占位图。 */
export function isPlaceholder(url: string): boolean {
  if (url === '') return true;
  if (PLACEHOLDER_PATTERN.test(url)) return true;
  // 1×1 透明 gif 的 base64 前缀（公众号与多数 CMS 都用它）。
  if (url.startsWith('data:') && url.length < 200) return true;
  return false;
}

/**
 * 把图片地址转成绝对地址。
 *
 * 剪藏最常见的另一个坑：相对路径（`/images/a.png`）在导出后就失效了。
 * `base` 是页面 URL，`new URL` 会处理协议相对（`//cdn/a.png`）、
 * 根相对（`/a.png`）、路径相对（`../a.png`）三种情况。
 */
export function absoluteUrl(url: string, base: string): string {
  if (url === '') return '';
  if (/^(?:https?|data|blob):/i.test(url)) return url;
  try {
    return new URL(url, base).toString();
  } catch {
    return url;
  }
}

/**
 * 从 HTML 里收集待下载的图片。
 *
 * 用正则扫 `<img>`：这一步在**已提取的正文 HTML** 上做，
 * 不是整页，所以不用担心复杂结构。而正文 HTML 是 `serialize` 出来的规范形式，
 * 属性都在双引号里，正则可以安全处理。
 */
export function collectImages(html: string, baseUrl: string): ClipImage[] {
  const out: ClipImage[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = parseAttrs(match[1] ?? '');
    const raw = pickImageUrl(attrs);
    if (!raw) continue;

    const url = absoluteUrl(raw, baseUrl);
    // 同一张图在文里出现多次只下载一次（公众号封面与正文常重复）。
    if (seen.has(url)) continue;
    seen.add(url);

    out.push({ original: (attrs['src'] ?? '').trim(), url, alt: (attrs['alt'] ?? '').trim() });
  }

  return out;
}

/**
 * 把正文 HTML 里的图片地址替换成「本地附件名」。
 *
 * `mapping` 是 `原地址 → 文件名`。下载失败的图**保留原地址**并在 HTML 里标记
 * `data-clip-failed`，让调用方能在报告里提示「3 张图片没能下载」。
 */
export function rewriteImages(
  html: string,
  baseUrl: string,
  mapping: ReadonlyMap<string, string>,
): { html: string; failed: number } {
  let failed = 0;
  const rewritten = html.replace(/<img\b([^>]*)>/gi, (whole, attrText: string) => {
    const attrs = parseAttrs(attrText);
    const raw = pickImageUrl(attrs);
    if (!raw) return whole;

    const url = absoluteUrl(raw, baseUrl);
    const local = mapping.get(url);
    if (!local) {
      failed += 1;
      return whole.replace('<img', '<img data-clip-failed="1"');
    }
    // 用本地文件名替换 `src`，并清掉懒加载属性（否则转换器可能又取到占位图）。
    return whole
      .replace(/\bsrc="[^"]*"/i, `src="${local}"`)
      .replace(/\sdata-(?:original|actualsrc|src|lazy-src|url)="[^"]*"/gi, '');
  });

  return { html: rewritten, failed };
}

/** 解析属性串（`a="1" b='2' c=3`）成对象。 */
function parseAttrs(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of text.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const key = (match[1] ?? '').toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (key !== '') attrs[key] = decodeEntities(value);
  }
  return attrs;
}

/** 解码 HTML 实体（`&amp;` 在 URL 里必须是 `&`，否则下载会 404）。 */
function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}
