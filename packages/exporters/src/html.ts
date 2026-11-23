/**
 * Markdown → 单文件 HTML（EXP-01）。
 *
 * 为什么手写渲染而不是引 `remark-rehype` + `rehype-stringify`：
 * - 依赖方向规则里 `exporters` 只能依赖 `core`/`shared`，不能依赖 `editor`；
 * - 即便引入，也只是把「mdast 节点 → HTML 标签」这个映射换个人写一遍，
 *   而我们需要的子集很小（块级 8 种 + 行内 8 种），自己写反而能精确控制输出。
 *
 * 输出目标是**自包含的单文件**：样式内联、图片可内联 base64。
 * 这样用户拿到一个 `.html` 双击就能看，不用管附件在哪。
 */

import type { RootContent } from 'mdast';

/** 渲染选项。 */
export interface HtmlOptions {
  /** 文档标题（一般取笔记标题）。 */
  title: string;
  /** 图片地址改写：返回 `null` 表示内联失败、保留原路径。 */
  resolveImage?: (src: string) => string | null;
  /** 是否把 `[[双链]]` 转成纯文本（导出场景没有「跳转」的概念）。 */
  flattenWikiLinks?: boolean;
  safe?: boolean | undefined;
}

/** 渲染结果。 */
export interface HtmlRenderResult {
  html: string;
  /** 内联成功的图片数量。 */
  inlinedImages: number;
  /** 内联失败、保留原路径的图片数量。 */
  missedImages: number;
}

/** Markdown（mdast）→ 完整 HTML 文档。 */
export function renderHtmlDocument(
  tree: { children: RootContent[] },
  options: HtmlOptions,
): HtmlRenderResult {
  const state: RenderState = { inlined: 0, missed: 0, options };
  const body = tree.children.map((node) => renderBlock(node, state)).join('\n');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
${options.safe ? "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">" : ''}
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<style>${BASE_STYLE}</style>
</head>
<body>
<article class="zznote">
${body}
</article>
</body>
</html>
`;

  return { html, inlinedImages: state.inlined, missedImages: state.missed };
}

interface RenderState {
  inlined: number;
  missed: number;
  options: HtmlOptions;
}

/** 渲染一个块级节点。 */
function renderBlock(node: RootContent, state: RenderState): string {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, node.depth));
      return `<h${level}>${renderInline(node.children, state)}</h${level}>`;
    }

    case 'paragraph':
      return `<p>${renderInline(node.children, state)}</p>`;

    case 'blockquote':
      return `<blockquote>${node.children.map((child) => renderBlock(child, state)).join('\n')}</blockquote>`;

    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul';
      // `start` 只对有序列表有意义；markdown 里 `5. x` 的起始号要保留。
      const start =
        node.ordered && typeof node.start === 'number' && node.start !== 1
          ? ` start="${node.start}"`
          : '';
      const items = node.children.map((item) => renderListItem(item, state));
      return `<${tag}${start}>\n${items.join('\n')}\n</${tag}>`;
    }

    case 'code': {
      // 语言写进 class 供高亮脚本识别（本导出不带高亮，但保留信息不花钱）。
      const lang = node.lang ? ` class="language-${escapeAttr(node.lang)}"` : '';
      return `<pre><code${lang}>${escapeHtml(node.value)}</code></pre>`;
    }

    case 'thematicBreak':
      return '<hr>';

    case 'table':
      return renderTable(node, state);

    case 'html':
      if (state.options.safe) return escapeHtml(node.value);
      // 原始 HTML 原样输出：导出的是用户自己的内容，且渲染目标是浏览器而非应用内。
      return node.value;

    case 'yaml':
      // frontmatter 不进正文。
      return '';

    case 'image': {
      // 独占一段的图片。
      return `<p>${renderImage(node, state)}</p>`;
    }

    case 'definition':
      // 引用式链接的定义块不产生输出（链接本身在行内渲染）。
      return '';

    case 'footnoteDefinition':
      return `<div class="footnote"><span class="footnote-label">[^${escapeHtml(node.identifier)}]</span>${node.children
        .map((child) => renderBlock(child, state))
        .join('')}</div>`;

    default:
      // 未知块：退化成段落，把文本内容保住，绝不静默丢内容。
      return `<p>${escapeHtml(plainText(node))}</p>`;
  }
}

/** 列表项。 */
function renderListItem(
  item: Extract<RootContent, { type: 'listItem' }>,
  state: RenderState,
): string {
  // 任务列表：`- [x]` 在 mdast 里是 listItem.checked。
  if (typeof item.checked === 'boolean') {
    const box = `<input type="checkbox" disabled${item.checked ? ' checked' : ''}> `;
    const inner = item.children
      .map((child, index) => {
        if (index === 0 && child.type === 'paragraph') {
          return box + renderInline(child.children, state);
        }
        return renderBlock(child, state);
      })
      .join('\n');
    return `<li class="task">${inner}</li>`;
  }

  const inner = item.children.map((child) => renderBlock(child, state)).join('\n');
  // 首个子节点若是段落，剥掉它的 `<p>`：列表项里的单段不需要额外包一层，
  // 否则渲染出来行距会明显偏大。嵌套列表（段落 + 子列表）也只剥第一段。
  const compact = inner.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
  return `<li>${compact}</li>`;
}

/** 表格。 */
function renderTable(node: Extract<RootContent, { type: 'table' }>, state: RenderState): string {
  const [head, ...body] = node.children;
  // 对齐信息在 table 节点的 `align` 数组上（每列一项），不在单元格上。
  const aligns = (node as { align?: (string | null)[] }).align ?? [];

  const renderRow = (row: Extract<RootContent, { type: 'tableRow' }>, cell: 'th' | 'td'): string =>
    `<tr>${row.children
      .map((item, index) => {
        const align = aligns[index];
        const style = align ? ` style="text-align:${align}"` : '';
        return `<${cell}${style}>${renderInline(item.children, state)}</${cell}>`;
      })
      .join('')}</tr>`;

  const thead = head ? `<thead>${renderRow(head, 'th')}</thead>` : '';
  const tbody =
    body.length > 0 ? `<tbody>${body.map((row) => renderRow(row, 'td')).join('')}</tbody>` : '';
  return `<table>${thead}${tbody}</table>`;
}

/** 渲染行内节点。 */
function renderInline(nodes: readonly RootContent[], state: RenderState): string {
  return nodes.map((node) => renderInlineNode(node as InlineNode, state)).join('');
}

/** mdast 的行内节点子集。 */
type InlineNode = RootContent & {
  children?: RootContent[];
  value?: string;
  url?: string;
  alt?: string | null;
  title?: string | null;
  identifier?: string;
};

function renderInlineNode(node: InlineNode, state: RenderState): string {
  switch (node.type) {
    case 'text': {
      const text = escapeHtml(node.value ?? '');
      // 导出场景没有「跳转」，`[[X]]` 转成纯文本更干净（手册 06 的说法：把双链转成标准链接）。
      return state.options.flattenWikiLinks ? stripWikiLink(text) : text;
    }

    case 'strong':
      return `<strong>${renderInline(node.children ?? [], state)}</strong>`;

    case 'emphasis':
      return `<em>${renderInline(node.children ?? [], state)}</em>`;

    case 'delete':
      return `<del>${renderInline(node.children ?? [], state)}</del>`;

    case 'inlineCode':
      return `<code>${escapeHtml(node.value ?? '')}</code>`;

    case 'link': {
      if (state.options.safe && !/^(?:https?:\/\/|mailto:)/i.test(node.url ?? ''))
        return renderInline(node.children ?? [], state);
      const title = node.title ? ` title="${escapeAttr(node.title)}"` : '';
      return `<a href="${escapeAttr(node.url ?? '')}"${title}>${renderInline(node.children ?? [], state)}</a>`;
    }

    case 'image':
      return renderImage(node, state);

    case 'break':
      return '<br>';

    case 'footnoteReference':
      return `<sup class="footnote-ref">[^${escapeHtml(node.identifier ?? '')}]</sup>`;

    default:
      // 未知行内：保住文本。
      if (node.value !== undefined) return escapeHtml(node.value);
      if (node.children) return renderInline(node.children, state);
      return '';
  }
}

/** 渲染图片，按需内联为 data URI。 */
function renderImage(node: InlineNode, state: RenderState): string {
  const rawSrc = node.url ?? '';
  const alt = node.alt ?? '';

  // Obsidian 的 `![alt](src|300)` 宽度语法。
  const [src, widthText] = splitWidth(rawSrc);
  const width = widthText ? Number(widthText) : null;
  const widthAttr = Number.isFinite(width) && width && width > 0 ? ` width="${width}"` : '';

  let finalSrc = src;
  const inlined = state.options.resolveImage?.(src) ?? null;
  if (inlined) {
    finalSrc = inlined;
    state.inlined += 1;
  } else if (state.options.resolveImage) {
    state.missed += 1;
  }

  if (state.options.safe && !inlined) return escapeHtml(alt);

  const title = node.title ? ` title="${escapeAttr(node.title)}"` : '';
  return `<img src="${escapeAttr(finalSrc)}" alt="${escapeAttr(alt)}"${title}${widthAttr}>`;
}

/** 拆出 `src|300` 的宽度。 */
export function splitWidth(raw: string): [string, string | null] {
  const match = /^(.*)\|(\d{1,4})$/.exec(raw);
  if (!match) return [raw, null];
  return [match[1] ?? raw, match[2] ?? null];
}

/** `[[链接|别名]]` → `别名`；`[[链接]]` → `链接`。 */
export function stripWikiLink(text: string): string {
  return text.replace(
    /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_whole, target: string, alias?: string) => (alias ?? target).trim(),
  );
}

/** 取 mdast 节点的纯文本（兜底用）。 */
function plainText(node: RootContent): string {
  const anyNode = node as { value?: string; children?: RootContent[] };
  if (typeof anyNode.value === 'string') return anyNode.value;
  if (anyNode.children) return anyNode.children.map(plainText).join('');
  return '';
}

/** HTML 转义（文本节点）。 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** HTML 转义（属性值）。 */
function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, '&#39;');
}

/**
 * 导出样式。
 *
 * 刻意写得像「读论文」而不是「像 Notion」：导出的 HTML 主要用途是存档与打印，
 * 窄行宽 + 衬线标题比应用内的紧凑排版更适合阅读。
 */
const BASE_STYLE = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 48px 24px 96px;
  background: #fff;
  color: #1f2328;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB",
    "Microsoft YaHei", sans-serif;
  font-size: 16px;
  line-height: 1.8;
}
.zznote { max-width: 720px; margin: 0 auto; }
h1, h2, h3, h4, h5, h6 { margin: 1.6em 0 0.6em; line-height: 1.35; font-weight: 600; }
h1 { font-size: 1.9em; margin-top: 0; }
h2 { font-size: 1.5em; padding-bottom: 0.24em; border-bottom: 1px solid #e5e7eb; }
h3 { font-size: 1.25em; }
h4 { font-size: 1.1em; }
h5, h6 { font-size: 1em; color: #57606a; }
p { margin: 0.8em 0; }
a { color: #0969da; text-decoration: none; }
a:hover { text-decoration: underline; }
strong { font-weight: 600; }
code {
  padding: 0.15em 0.35em;
  border-radius: 4px;
  background: #f3f4f6;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.9em;
}
pre {
  margin: 1em 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: #f6f8fa;
  overflow-x: auto;
}
pre code { padding: 0; background: none; font-size: 0.88em; line-height: 1.7; }
blockquote {
  margin: 1em 0;
  padding: 0.2em 0 0.2em 1em;
  border-left: 3px solid #d0d7de;
  color: #57606a;
}
ul, ol { margin: 0.8em 0; padding-left: 1.6em; }
li { margin: 0.3em 0; }
li > p { margin: 0.2em 0; }
li.task { list-style: none; margin-left: -1.3em; }
li.task input { margin-right: 0.4em; }
table { margin: 1em 0; border-collapse: collapse; width: 100%; font-size: 0.94em; }
th, td { padding: 6px 12px; border: 1px solid #d0d7de; text-align: left; }
th { background: #f6f8fa; font-weight: 600; }
hr { margin: 2em 0; border: none; border-top: 1px solid #e5e7eb; }
img { max-width: 100%; height: auto; border-radius: 4px; }
.footnote { margin: 0.6em 0; font-size: 0.9em; color: #57606a; }
.footnote-label { margin-right: 0.4em; color: #8c959f; }
.footnote-ref { font-size: 0.75em; }
del { color: #8c959f; }
@media print {
  body { padding: 0; }
  .zznote { max-width: none; }
  pre, blockquote, table { page-break-inside: avoid; }
}
`;
