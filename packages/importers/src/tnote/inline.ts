/**
 * `.tnote` 行内节点的 Markdown 渲染（IMP-03）。
 *
 * 与 `markdown.ts`（块级）分开：行内层的规则密度高（转义、mark 嵌套顺序、
 * 代码围栏长度），混在块级渲染里会很快冲破 400 行上限。
 */

import type { TnoteAssetRef, TnoteMark, TnoteNode } from './types';

/** 渲染上下文：图片下标、已收集的图片、警告。 */
export interface RenderContext {
  /** 全文图片序号（与 `collectAssets` 使用同一个遍历器，必须一致）。 */
  imageIndex: number;
  assets: TnoteAssetRef[];
  warnings: string[];
  /** 图片 `src` 改写函数；返回 `null` 表示保留原值。 */
  imageSrc?: (ref: TnoteAssetRef) => string | null;
  /** 已经警告过的节点类型，避免同一个未知节点刷几百条。 */
  warned: Set<string>;
}

/** 新建一个渲染上下文。 */
export function createContext(imageSrc?: (ref: TnoteAssetRef) => string | null): RenderContext {
  return { imageIndex: 0, assets: [], warnings: [], imageSrc, warned: new Set() };
}

/** 记一次「只报一次」的警告。 */
export function warnOnce(ctx: RenderContext, key: string, message: string): void {
  if (ctx.warned.has(key)) return;
  ctx.warned.add(key);
  ctx.warnings.push(message);
}

/**
 * 转义行内文本里的 Markdown 语法字符。
 *
 * 只转义「会造成误解析」的几个：反斜杠、星号、下划线、反引号、方括号、尖括号。
 * **不转义** `#`、`-`、`>`、`|`、`~`：它们只在行首或表格里才有意义，
 * 由调用方（块级渲染 / 表格单元格）单独处理；无条件加反斜杠会让中文正文
 * 到处是 `\`，可读性比误解析更糟。
 */
export function escapeText(value: string): string {
  return value.replace(/[\\*_`[\]<]/g, (char) => `\\${char}`);
}

/** 行首可能被误认成块语法的字符前缀，补一个反斜杠。 */
export function escapeBlockStart(line: string): string {
  if (/^(?:#{1,6}\s|[-+*]\s|>\s?|\d+[.)]\s|={2,}$|-{2,}$|~{3,}|`{3,})/.test(line)) {
    return `\\${line}`;
  }
  return line;
}

/** 渲染一串行内节点。`hardBreak` 会变成真的换行。 */
export function renderInline(nodes: readonly TnoteNode[] | undefined, ctx: RenderContext): string {
  if (!nodes || nodes.length === 0) return '';
  let out = '';
  for (const node of nodes) out += renderInlineNode(node, ctx);
  return out;
}

function renderInlineNode(node: TnoteNode, ctx: RenderContext): string {
  switch (node.type) {
    case 'text':
      return applyMarks(node.text ?? '', node.marks ?? [], ctx);

    case 'hardBreak':
      return '\n';

    case 'image':
      return renderImage(node, ctx);

    case 'emoji':
      // 旧版 Pro emoji 节点存的是短码名（`smile`），Markdown 里还原成 `:smile:`。
      return `:${String(node.attrs?.name ?? '')}:`;

    case 'inlineMath':
    case 'mathInline':
      return renderMath(node);

    case 'mention':
      return `@${String(node.attrs?.label ?? node.attrs?.id ?? '')}`;

    case 'hyperlink':
      // @docs.plus 的 hyperlink 是节点而非 mark；href 在 attrs 里。
      return renderInlineLink(renderInline(node.content, ctx), String(node.attrs?.href ?? ''));

    case 'AISuggestionInline':
      // 旧版 AI 建议节点只是个灰字占位，内容在 attrs.text 里。
      return escapeText(String(node.attrs?.text ?? ''));

    case 'applicationFileComponent':
      return renderApplicationFile(node);

    default: {
      // 未知行内节点：递归取文本，保住内容（绝不静默丢）。
      if (node.content && node.content.length > 0) {
        warnOnce(ctx, `inline:${node.type}`, `未知行内节点 ${node.type}，已按纯文本保留`);
        return renderInline(node.content, ctx);
      }
      if (typeof node.text === 'string') return escapeText(node.text);
      warnOnce(ctx, `inline:${node.type}`, `未知行内节点 ${node.type}，内容为空已跳过`);
      return '';
    }
  }
}

/** 把 marks 包到文本外面。顺序固定：链接最外，代码最内。 */
function applyMarks(text: string, marks: readonly TnoteMark[], ctx: RenderContext): string {
  if (text === '') return '';

  const has = (type: string): boolean => marks.some((mark) => mark.type === type);
  const code = has('code');

  // 代码里的内容不能再转义，否则反斜杠会原样显示。
  const body = code ? wrapCode(text) : escapeText(text);

  if (code) {
    // 代码标记已经处理了自身的首尾空格；link 仍包在外层。
    return wrapLink(body, marks);
  }

  /**
   * 首尾空格必须移到标记**外面**。
   *
   * `**本周完成 **` 在 CommonMark 里不是强调：右侧定界符前一字符是空格，
   * 判定为「不能闭合」，整串退化成字面量。旧文档里 `text: "本周完成 "`
   * （后跟普通文本）这种带尾空格的节点非常常见，不处理就会大面积丢格式。
   */
  const leading = /^\s*/.exec(text)![0];
  const trailing = /\s*$/.exec(text.slice(leading.length))![0];
  let out = body;

  // `body` 是对原文做的转义，首尾空白不受转义影响，可以直接按长度裁。
  if (leading !== '' || trailing !== '') {
    out = out.slice(leading.length, out.length - trailing.length);
  }

  // 裁完是空的（`text` 全是空白）：不能输出 `****`——那是四个星号字面量。
  if (out === '') return `${leading}${trailing}`;

  if (has('highlight')) out = `==${out}==`;
  if (has('strike')) out = `~~${out}~~`;
  if (has('italic')) out = `*${out}*`;
  if (has('bold')) out = `**${out}**`;

  if (has('underline')) {
    warnOnce(ctx, 'mark:underline', '下划线格式没有 Markdown 等价语法，已保留文字、去掉样式');
  }
  if (has('subscript')) out = `<sub>${out}</sub>`;
  if (has('superscript')) out = `<sup>${out}</sup>`;
  if (has('textStyle') && !has('color')) {
    // 只有字号/字体的 textStyle 无信息量，忽略。
  }

  return wrapLink(`${leading}${out}${trailing}`, marks);
}

/** 需要时给已渲染文本套上链接。 */
function wrapLink(body: string, marks: readonly TnoteMark[]): string {
  const link = marks.find((mark) => mark.type === 'link');
  if (!link) return body;
  return renderInlineLink(body, String(link.attrs?.href ?? ''));
}

/** 行内链接；href 里有空格时用尖括号包住，否则 Markdown 会截断。 */
function renderInlineLink(label: string, href: string): string {
  const text = label === '' ? escapeText(href) : label;
  if (href === '') return text;
  const target = /\s/.test(href) ? `<${href}>` : href;
  return `[${text}](${target})`;
}

/** 行内代码：围栏长度取「内容里最长反引号段 + 1」。 */
function wrapCode(value: string): string {
  const longest = /`+/g;
  let max = 0;
  for (const match of value.match(longest) ?? []) max = Math.max(max, match.length);
  const fence = '`'.repeat(max + 1);
  // 首尾是反引号或有空格时，CommonMark 要求补空格。
  const pad = /^`|`$|^\s|\s$/.test(value) ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

/** 公式节点：`$$…$$`。 */
function renderMath(node: TnoteNode): string {
  const latex = String(node.attrs?.latex ?? '').trim();
  if (latex === '') return '';
  return node.type === 'blockMath' || node.type === 'mathBlock' ? `$$\n${latex}\n$$` : `$${latex}$`;
}

/**
 * 图片：收集引用并把 `src` 交给上层改写。
 *
 * 旧版的 `ImageResize` 存的是 `width: '80%'` 百分比，而新仓库的语法是
 * `![alt](src|300)`（只接受像素）。百分比不写进去——写进去新编辑器会当成
 * URL 的一部分，图片直接加载失败。
 */
function renderImage(node: TnoteNode, ctx: RenderContext): string {
  const src = String(node.attrs?.src ?? '');
  const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
  const ref: TnoteAssetRef = { index: ctx.imageIndex, src, alt };
  ctx.imageIndex += 1;
  ctx.assets.push(ref);

  const rewritten = ctx.imageSrc?.(ref) ?? null;
  if (src === '' && rewritten === null) return '';

  const width = Number(node.attrs?.width);
  const suffix = Number.isFinite(width) && width > 0 ? `|${Math.round(width)}` : '';
  const target = rewritten ?? src;
  // 路径里有空格时 Obsidian 也接受，但 Markdown 解析要求用尖括号。
  const url = /\s/.test(target) ? `<${target}>` : target;
  return `![${escapeText(alt)}](${url}${suffix})`;
}

/**
 * 旧版「附件卡片」节点。
 *
 * `url` 是 `file:///Users/xxx/...` 形式的**旧机器绝对路径**，迁移后一定打不开，
 * 所以不生成链接，只留一行可读的文字；`http(s)` 的才有意义，生成链接。
 */
function renderApplicationFile(node: TnoteNode): string {
  const url = String(node.attrs?.url ?? '');
  const name = String(node.attrs?.name ?? '附件');
  const size = String(node.attrs?.size ?? '');
  const suffix = size === '' ? '' : `（${size}）`;

  if (/^https?:\/\//i.test(url)) return `[${escapeText(name)}](${url})${suffix}`;
  return `📎 ${escapeText(name)}${suffix}`;
}
