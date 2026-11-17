/**
 * 可折叠提示块的 mdast 辅助（ED-07）。
 *
 * 文件里的写法（Obsidian 兼容，手册 03）：
 *
 * ```md
 * > [!tip]- 标题
 * > 内容
 * ```
 *
 * remark 把它解析成一个 `blockquote`，第一个段落的文本以 `[!tip]- 标题\n内容` 开头。
 * 编辑器里它是「折叠块」（`details`）。只有带 `-`/`+` 的才转成折叠块；
 * 不带的普通提示块 `> [!note] 标题` 不能折叠，仍按引用块处理，免得凭空多出折叠能力。
 *
 * 这里只做 mdast 层面的拆分与拼装，不碰 Tiptap，也方便单测。
 */

import type { Blockquote, BlockContent, Paragraph, PhrasingContent, RootContent } from 'mdast';

/** 拆出来的折叠提示块。 */
export interface FoldableCallout {
  /** `note` / `tip` / `warning` 等，保持原文大小写。 */
  calloutType: string;
  /** `-` 默认收起，`+` 默认展开。 */
  fold: '-' | '+';
  /** 标题那一行的行内内容。 */
  title: PhrasingContent[];
  /** 标题下一行起、仍在同一个段落里的内容（可能为空）。 */
  firstParagraph: PhrasingContent[];
  /** 第一个段落之后的其余块。 */
  rest: RootContent[];
}

const HEAD = /^\[!([A-Za-z][\w-]*)\]([+-])(?:[ \t]+|(?=\n)|$)/;

/** 把行内内容按第一个换行拆成「标题」和「余下」。 */
function splitFirstLine(children: readonly PhrasingContent[]): {
  title: PhrasingContent[];
  rest: PhrasingContent[];
} {
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (child.type === 'break') {
      return {
        title: children.slice(0, i) as PhrasingContent[],
        rest: children.slice(i + 1) as PhrasingContent[],
      };
    }
    if (child.type === 'text') {
      const at = child.value.indexOf('\n');
      if (at === -1) continue;
      const before = child.value.slice(0, at);
      const after = child.value.slice(at + 1);
      const title = children.slice(0, i) as PhrasingContent[];
      if (before) title.push({ type: 'text', value: before });
      const rest: PhrasingContent[] = [];
      if (after) rest.push({ type: 'text', value: after });
      rest.push(...(children.slice(i + 1) as PhrasingContent[]));
      return { title, rest };
    }
  }
  return { title: [...children], rest: [] };
}

/** 不是可折叠提示块时返回 `null`。 */
export function parseFoldableCallout(node: Blockquote): FoldableCallout | null {
  const first = node.children[0];
  if (!first || first.type !== 'paragraph') return null;
  const lead = first.children[0];
  if (!lead || lead.type !== 'text') return null;

  const match = HEAD.exec(lead.value);
  if (!match) return null;

  // 去掉 `[!type]-` 前缀，剩下的才是标题的开头。
  const stripped: PhrasingContent[] = [...first.children];
  const remainder = lead.value.slice(match[0].length);
  if (remainder) stripped[0] = { type: 'text', value: remainder };
  else stripped.shift();

  const { title, rest } = splitFirstLine(stripped);
  return {
    calloutType: match[1]!,
    fold: match[2] as '-' | '+',
    title,
    firstParagraph: rest,
    rest: node.children.slice(1) as RootContent[],
  };
}

/**
 * 反向：由标题与内容块拼出 `blockquote`。
 *
 * 内容的第一个段落并进标题段落（用 `\n` 连接），这样输出是
 * `> [!tip]- 标题\n> 内容`，与常见写法一致，而不是中间多一行空的 `>`。
 */
export function buildFoldableCallout(input: {
  calloutType: string;
  fold: '-' | '+';
  title: PhrasingContent[];
  content: BlockContent[];
}): Blockquote {
  const head: PhrasingContent[] = [
    {
      type: 'text',
      value: `[!${input.calloutType}]${input.fold}${input.title.length > 0 ? ' ' : ''}`,
    },
    ...input.title,
  ];

  const content = [...input.content];
  // 末尾的空段落没有意义，留着会多出一行空的 `>`。
  while (content.length > 0) {
    const last = content[content.length - 1];
    if (last && last.type === 'paragraph' && last.children.length === 0) content.pop();
    else break;
  }

  const [firstBlock, ...others] = content;
  if (firstBlock && firstBlock.type === 'paragraph' && firstBlock.children.length > 0) {
    head.push({ type: 'text', value: '\n' }, ...firstBlock.children);
    return { type: 'blockquote', children: [{ type: 'paragraph', children: head }, ...others] };
  }

  const title: Paragraph = { type: 'paragraph', children: head };
  return { type: 'blockquote', children: [title, ...content] };
}

/**
 * 保存时 remark 会把行首的 `[!tip]` 转义成 `\[!tip]`，那样提示块语法就坏了。
 * 只还原引用块行首的这一种情形，其余转义一律不动。
 */
export function unescapeCalloutHead(markdown: string): string {
  return markdown.replace(/^((?:[ \t]*>)+[ \t]?)\\\[!/gm, '$1[!');
}
