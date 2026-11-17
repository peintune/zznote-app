/**
 * `.docx` 的行内渲染（EXP-02）。
 *
 * 从 `docx.ts` 拆出来：块级结构（段落/标题/列表/表格）与行内样式（粗体、代码、
 * 图片、链接）是两层独立的东西，混在一个文件里会顶到 400 行上限。
 *
 * 这一层的核心约束是 **`w:rPr` 的组装顺序**：Word 对 `rFonts`/`b`/`i`/`strike`
 * 有要求（字体在最前），顺序错了 Word 会忽略整段样式却不报错。
 */

import type { Image, PhrasingContent } from 'mdast';

import { escapeXml } from './docx-escape';

/** 渲染上下文（与 `docx.ts` 共用同一份状态）。 */
export interface InlineContext {
  nextImageId: number;
  relationships: { id: string; target: string }[];
  media: { path: string; data: Uint8Array }[];
  images: Map<string, { data: Uint8Array; ext: string }>;
  warnings: string[];
  inlineImages: number;
  seen: Map<string, string>;
}

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
}

export function runsFromPhrasing(
  children: readonly PhrasingContent[],
  ctx: InlineContext,
  bold = false,
): string {
  const out: string[] = [];
  for (const child of children) {
    out.push(runFor(child, ctx, { bold }));
  }
  return out.join('');
}

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
}

/** 单个行内节点 → `w:r`。 */
export function runFor(node: PhrasingContent, ctx: InlineContext, style: RunStyle): string {
  switch (node.type) {
    case 'text':
      return textRun(node.value, style);

    case 'strong':
      return runsFromPhrasing(node.children, ctx, true);

    case 'emphasis':
      return runsFromPhrasingStyled(node.children, ctx, { ...style, italic: true });

    case 'delete':
      return runsFromPhrasingStyled(node.children, ctx, { ...style, strike: true });

    case 'inlineCode':
      return monoRun(node.value, style);

    case 'link':
      // 链接：文字保留 + 括号里给 URL。Word 的超链接关系要额外的 rels 条目，
      // 在只有「看得懂」这个目标时，纯文本 URL 更可靠（复制出来就能用）。
      return `${runsFromPhrasing(node.children, ctx, style.bold)}${textRun(` (${node.url})`, {
        ...style,
        italic: true,
      })}`;

    case 'break':
      return '<w:r><w:br/></w:r>';

    case 'image':
      return imageRun(node, ctx);

    case 'html':
      return textRun(node.value, style);

    case 'footnoteReference':
      return textRun(`[^${node.identifier}]`, style);

    default: {
      const nested = (node as { children?: PhrasingContent[] }).children;
      if (Array.isArray(nested)) return runsFromPhrasingStyled(nested, ctx, style);
      const value = (node as { value?: string }).value;
      return typeof value === 'string' ? textRun(value, style) : '';
    }
  }
}

/** 带完整样式的行内渲染（strong/italic/strike 内部）。 */
export function runsFromPhrasingStyled(
  children: readonly PhrasingContent[],
  ctx: InlineContext,
  style: RunStyle,
): string {
  const out: string[] = [];
  for (const child of children) {
    if (child.type === 'text') out.push(textRun(child.value, style));
    else if (child.type === 'strong')
      out.push(runsFromPhrasingStyled(child.children, ctx, { ...style, bold: true }));
    else if (child.type === 'emphasis')
      out.push(runsFromPhrasingStyled(child.children, ctx, { ...style, italic: true }));
    else if (child.type === 'delete')
      out.push(runsFromPhrasingStyled(child.children, ctx, { ...style, strike: true }));
    else out.push(runFor(child, ctx, style));
  }
  return out.join('');
}

/** 一个普通文本 run。 */
export function textRun(value: string, style: RunStyle = {}): string {
  if (value === '') return '';
  const props = runProps(style);
  return `<w:r>${props}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
}

/** 等宽 run（行内代码与代码块）。 */
export function monoRun(value: string, style: RunStyle = {}): string {
  const props = runProps({ ...style }, 'Consolas');
  return `<w:r>${props}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
}

/** 组装 `w:rPr`。 */
export function runProps(style: RunStyle, font?: string): string {
  const parts: string[] = [];
  if (font) parts.push(`<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/>`);
  if (style.bold) parts.push('<w:b/>');
  if (style.italic) parts.push('<w:i/>');
  if (style.strike) parts.push('<w:strike/>');
  return parts.length === 0 ? '' : `<w:rPr>${parts.join('')}</w:rPr>`;
}

/** 图片：把字节放进 `media/`，正文用 `drawing` 引用。 */
export function imageRun(node: Image, ctx: InlineContext): string {
  // Obsidian 的 `![](a.png|300)` 在 mdast 里整串都是 url，去掉宽度后缀才能查到附件。
  const url = node.url.replace(/\|\d{1,4}$/, '');
  const asset = ctx.images.get(url);
  if (!asset) {
    // 拿不到字节就降级成文字：静默丢图会让用户以为图片坏了。
    ctx.warnings.push(`图片未找到附件，已写成文字：${url}`);
    return textRun(`[图片：${node.alt ?? url}]`, { italic: true });
  }

  const existing = ctx.seen.get(url);
  const relId = existing ?? `rId${ctx.nextImageId++}`;
  if (!existing) {
    const ext = asset.ext.replace(/^\./, '') || 'png';
    const target = `media/image${ctx.media.length + 1}.${ext}`;
    ctx.media.push({ path: `word/${target}`, data: asset.data });
    ctx.relationships.push({ id: relId, target });
    ctx.seen.set(url, relId);
    ctx.inlineImages += 1;
  }

  // 尺寸用 EMU（1/914400 英寸）：6 英寸宽、4:3 估高。不解码图片拿真实宽高（那要引图像库）。
  const cx = 5_486_400;
  const cy = 3_657_600;
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${ctx.nextImageId}" name="image"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="image"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** 一个段落。 */
export function paragraphXml(runs: string, style?: string, extraPPr = ''): string {
  const props: string[] = [];
  if (style) props.push(`<w:pStyle w:val="${style}"/>`);
  props.push(extraPPr);
  const pPr = props.filter(Boolean).join('');
  return `<w:p>${pPr === '' ? '' : `<w:pPr>${pPr}</w:pPr>`}${runs}</w:p>`;
}
