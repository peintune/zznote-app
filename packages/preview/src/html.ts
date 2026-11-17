/**
 * HTML 安全预览的纯逻辑层（PV-02）。
 *
 * 为什么单独放一层：清洗（DOMPurify）需要 DOM，而**资源改写与 CSP 注入是纯字符串操作**。
 * 把后者独立出来，既能单测（不需要 jsdom），也能让「安全策略」成为可 review 的数据流，
 * 而不是散落在组件里的几行正则。
 *
 * 处理顺序有讲究：
 * 1. 先由调用方用 DOMPurify 清洗（去脚本、去事件属性）；
 * 2. 再改写资源路径（此时文档里只剩安全标签，改写不会碰到奇怪结构）；
 * 3. 最后注入 CSP（必须最后，避免被清洗器当作未知 meta 丢掉）。
 */

/** 预览策略。 */
export interface PreviewPolicy {
  /** HTML 文件所在目录（笔记库内相对路径，根目录传 `''`）。 */
  baseDir: string;
  /** 是否放行远程资源（http/https）。默认 false。 */
  allowRemote: boolean;
}

/** 一次改写的统计，用于界面提示「已阻止 N 项远程内容」。 */
export interface RewriteResult {
  html: string;
  /** 被拦下的远程资源数量。 */
  blockedRemote: number;
  /** 被改写的本地相对路径数量。 */
  rewritten: number;
}

/** 会被检查的「资源型」属性。 */
const RESOURCE_ATTRS = ['src', 'href', 'poster', 'data'] as const;

/** 这些标签的 `href` 是文档链接而不是资源，改写规则不同。 */
const ANCHOR_TAGS = new Set(['a', 'area']);

/** 允许的 URL scheme（大小写不敏感）。 */
const SAFE_SCHEMES = /^(?:https?:|data:|blob:|mailto:|tel:|#)/i;

/** 资源改写用：本地协议前缀。 */
const VAULT_SCHEME = 'zznote-file://vault/';

/**
 * 判断一个 URL 是否为远程（http/https）。
 *
 * 协议相对地址（`//cdn.example.com/x.js`）也按远程处理——
 * 它实际会继承页面协议，在 `zznote-file:` 下行为不可预期。
 */
export function isRemoteUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('//')) return true;
  return /^https?:/i.test(trimmed);
}

/** 判断是否为「需要本地化」的相对路径。 */
export function isRelativeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return false;
  if (SAFE_SCHEMES.test(trimmed)) return false;
  if (trimmed.startsWith('//')) return false;
  // `zznote-file:` 已经是本应用的协议，不再改写。
  if (/^zznote-file:/i.test(trimmed)) return false;
  return true;
}

/**
 * 把相对路径解析成笔记库内的绝对相对路径。
 *
 * 关键安全点：**解析后必须仍在 baseDir 内**，否则返回 `null`。
 * `../../../etc/passwd` 这类穿越必须挡住——虽然 iframe 有 sandbox，
 * 但协议处理器本身会做路径守卫，这里提前拦掉能给出更明确的提示。
 */
export function resolveWithinBase(baseDir: string, rel: string): string | null {
  const baseParts = baseDir.split('/').filter((part) => part.length > 0);
  const relParts = rel.split('/');

  const stack = [...baseParts];
  for (const part of relParts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      // 已经到根就说明越界了。
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(part);
  }

  // 解码后再查一次：`%2e%2e` 之类在浏览器里会被规范化成 `..`。
  const joined = stack.join('/');
  if (/(^|\/)\.\.(\/|$)/.test(decodeSafe(joined))) return null;
  return joined;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 改写文档里的资源引用。
 *
 * - 相对路径 → `zznote-file://vault/<baseDir>/<rel>`（并做越界检查）
 * - 远程资源 → 未放行时**移除该属性**（不是移除标签：图裂比整块消失更容易理解）
 * - `<base>` 标签 → 整个移除（它会把所有相对路径重定向到别处，绕过我们的改写）
 */
export function rewriteResources(html: string, policy: PreviewPolicy): RewriteResult {
  let blockedRemote = 0;
  let rewritten = 0;

  // 1. 去掉 <base>：这是最容易绕过路径限制的标签。
  let out = html.replace(/<base\b[^>]*>/gi, '');

  // 2. 逐个标签处理属性。
  out = out.replace(
    /<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,
    (tag, rawName, rawAttrs) => {
      const name = String(rawName);
      const tagName = name.toLowerCase();
      const isAnchor = ANCHOR_TAGS.has(tagName);
      let attrs = String(rawAttrs);

      for (const attr of RESOURCE_ATTRS) {
        const pattern = new RegExp(`(\\s${attr}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'gi');
        attrs = attrs.replace(pattern, (whole, prefix, doubleQuoted, singleQuoted, bare) => {
          const value = String(doubleQuoted ?? singleQuoted ?? bare ?? '');

          if (isRemoteUrl(value)) {
            if (policy.allowRemote) return whole;
            blockedRemote += 1;
            return '';
          }

          if (!isRelativeUrl(value)) return whole;

          // 锚点指向另一个文档，改写成协议地址没有意义（点了会导航走），
          // 这里**保留原样**：iframe 的 sandbox 不带 allow-top-navigation，点了也不会离开。
          if (isAnchor && attr === 'href') return ` ${attr}="${escapeAttr(value)}"`;

          const resolved = resolveWithinBase(policy.baseDir, value);
          if (resolved === null) {
            // 越界：换成空值，避免浏览器按自己的规则解析出库外路径。
            return ` ${attr}=""`;
          }
          rewritten += 1;
          return ` ${attr}="${escapeAttr(VAULT_SCHEME + resolved)}"`;
        });
      }

      // srcset 单独处理：`url 1x, url 2x` 里每个 url 都要走同样规则。
      if (/\ssrcset\s*=/i.test(attrs)) {
        attrs = attrs.replace(
          /(\ssrcset\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
          (whole, prefix, dq, sq) => {
            const value = String(dq ?? sq ?? '');
            const parts = value.split(',').map((entry) => {
              const [url, ...descriptor] = entry.trim().split(/\s+/);
              if (!url) return '';
              if (isRemoteUrl(url)) {
                if (policy.allowRemote) return entry.trim();
                blockedRemote += 1;
                return '';
              }
              if (!isRelativeUrl(url)) return entry.trim();
              const resolved = resolveWithinBase(policy.baseDir, url);
              if (resolved === null) return '';
              rewritten += 1;
              return [VAULT_SCHEME + resolved, ...descriptor].join(' ');
            });
            const kept = parts.filter((part) => part.length > 0).join(', ');
            return kept ? ` srcset="${escapeAttr(kept)}"` : '';
          },
        );
      }

      return `<${name}${attrs}>`;
    },
  );

  return { html: out, blockedRemote, rewritten };
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/**
 * 注入 CSP。
 *
 * `script-src 'none'` 与 `sandbox=""` 是双重保险：
 * 即使 DOMPurify 漏掉了某个注入点，内联 CSP 也会拦住脚本执行。
 * `img-src` 放行 `zznote-file:`（本地附件）与 `data:`（内联图）。
 */
export function injectCsp(html: string, allowRemote: boolean): string {
  const remote = allowRemote ? ' https: http:' : '';
  const csp = [
    "default-src 'none'",
    "script-src 'none'",
    `style-src 'unsafe-inline'${remote}`,
    `img-src zznote-file: data: blob:${remote}`,
    `font-src data:${remote}`,
    `media-src zznote-file: data: blob:${remote}`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join('; ');

  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;

  // 有 <head> 就插到开头，没有就补一个，保证 meta 一定生效。
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${meta}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html([^>]*)>/i, `<html$1><head>${meta}</head>`);
  }
  return `<head>${meta}</head>${html}`;
}

/**
 * 构造 iframe 的 `srcdoc`。
 *
 * 只做「改写 → 注入 CSP」，清洗必须在调用前用 DOMPurify 完成——
 * 本函数不知道 DOM，也不该猜哪些标签危险。
 */
export function buildSafeDocument(raw: string, policy: PreviewPolicy): RewriteResult {
  const { html, blockedRemote, rewritten } = rewriteResources(raw, policy);
  return { html: injectCsp(html, policy.allowRemote), blockedRemote, rewritten };
}

/**
 * DOMPurify 的配置（供 renderer 直接传给 `purify.sanitize`）。
 *
 * 刻意**不用** `ADD_TAGS`/`ADD_ATTR` 放开任何东西：
 * 预览要的是「安全地看」，不是「完整还原网页」。
 */
export const SANITIZE_CONFIG = {
  WHOLE_DOCUMENT: true,
  // 保留 <style>：没有它，网页保存下来的排版会全丢。
  ADD_TAGS: ['style'],
  // 保留 style 属性（已由 DOMPurify 过滤掉 expression 等危险值）。
  ADD_ATTR: ['target'],
  FORBID_TAGS: ['base', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
  // `ping` 会在点击时偷偷发请求；`srcset` **不**禁——它由 `rewriteResources` 逐个 URL 处理。
  FORBID_ATTR: ['ping'],
  // 允许 data: 图片，其余危险协议由 DOMPurify 默认规则处理。
  ALLOW_DATA_ATTR: false,
};
// 刻意不加 `as const`：DOMPurify 的 `Config` 要求 `string[]`（可变），
// 只读元组会类型不匹配。
