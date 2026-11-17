/**
 * 笔记库内资源路径 → 可渲染的 URL（UI-04）。
 *
 * 背景是一个真实故障：在笔记里 `![x](附件/2026-11/red.png)` 显示不出来。
 *
 * 原因：`<img src="附件/2026-11/red.png">` 是**相对路径**，而页面本身跑在
 * `zznote-file://app/index.html` 下，于是浏览器把它解析成
 * `zznote-file://app/附件/2026-11/red.png` —— 那是**应用自身的静态资源**域，
 * 不是笔记库域，必然 404。
 *
 * 正确做法是把相对路径映射到 `zznote-file://vault/<相对路径>`（主进程的协议
 * 处理器按 hostname 区分 app/vault 两个域，见 `main/protocol.ts`）。
 *
 * 只处理「需要映射的」路径：
 * - `http(s):` / `data:` / `blob:` / `file:` 原样返回（外链图片、粘贴的 base64）；
 * - 已是 `zznote-file://` 的原样返回（幂等，避免二次编码）；
 * - 其它（含 `/` 开头的绝对路径）当作笔记库内相对路径。
 */

const VAULT_SCHEME = 'zznote-file://vault/';

/** 有自己协议的 URL 不该被映射进笔记库域。 */
const PASSTHROUGH = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * 把 Markdown 里的图片 src 转成可渲染 URL。
 *
 * 逐段 `encodeURIComponent` 而不是整体 `encodeURI`：文件名里可能有 `#`、`?`，
 * 整体编码会把它们当成 URL 的 fragment/query 分隔符，路径就断了。
 */
export function assetUrl(src: string): string {
  const raw = src.trim();
  if (!raw) return '';
  if (raw.startsWith(VAULT_SCHEME)) return raw;
  if (PASSTHROUGH.test(raw)) return raw;

  // `./附件/a.png` 与 `/附件/a.png` 都归一到同一种相对形式。
  const relative = raw.replace(/^\.\//, '').replace(/^\/+/, '');
  return `${VAULT_SCHEME}${relative
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')}`;
}

/**
 * 反向：把可渲染 URL 还原成 Markdown 里该写的相对路径。
 *
 * 保存时必须还原——否则用户打开再保存，Markdown 里的
 * `![x](附件/a.png)` 会变成 `![x](zznote-file://vault/附件/a.png)`，
 * 换一台机器或用 Obsidian 打开就全断了。
 */
export function assetSrc(url: string): string {
  if (!url.startsWith(VAULT_SCHEME)) return url;
  const rest = url.slice(VAULT_SCHEME.length);
  try {
    return rest
      .split('/')
      .map((segment) => decodeURIComponent(segment))
      .join('/');
  } catch {
    // 编码损坏（极少数手写 URL）时退回原样，不因为一张图让整篇保存失败。
    return rest;
  }
}
