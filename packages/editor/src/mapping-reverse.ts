/**
 * Tiptap JSON → mdast（反向转换）。
 *
 * 只处理编辑器里可能出现的节点类型；未知类型退化成段落，把其文本内容保住，
 * 绝不静默丢内容。与 `mapping.ts` 的正向转换分开存放，避免单文件过长。
 */

import type {
  BlockContent,
  Blockquote,
  Code,
  FootnoteDefinition,
  Heading,
  List,
  ListItem,
  Paragraph,
  PhrasingContent as Phrasing,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
  ThematicBreak,
} from 'mdast';

import { buildFoldableCallout } from './callout';
import { COMMON_EMOJIS } from './emoji-data';
import type { TiptapDoc, TiptapNode } from './mapping-types';

/**
 * Tiptap 节点 → mdast。只处理编辑器里可能出现的节点类型；
 * 未知类型退化成段落，把其文本内容保住，绝不静默丢内容。
 */
export function tiptapToMdast(node: TiptapNode): RootContent[] {
  switch (node.type) {
    case 'paragraph':
      return [paragraphNode(node)];

    case 'heading':
      return [headingNode(node)];

    case 'blockquote':
      return [blockquoteNode(node)];

    case 'details':
      return [detailsNode(node)];

    case 'blockMath':
      return [{ type: 'math', value: String(node.attrs?.latex ?? '') } as RootContent];

    case 'footnoteDef':
      return [footnoteDefinitionNode(node)];

    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return [listFromTiptap(node)];

    case 'codeBlock':
      return [codeNode(node)];

    case 'horizontalRule':
      return [{ type: 'thematicBreak' } as ThematicBreak];

    case 'table':
      return [tableFromTiptap(node)];

    case 'image':
      // 独占一段的图片：图片本身是行内节点，必须作为段落的子节点，
      // 不能直接交给 paragraphNode（它只读 node.content，会把图片丢掉）。
      return [{ type: 'paragraph', children: inlineFromTiptap(node) }];

    default:
      return [paragraphNode(node)];
  }
}

export function tiptapDocToMdast(doc: TiptapDoc): Root {
  const children: RootContent[] = [];
  for (const node of doc.content) {
    children.push(...tiptapToMdast(node));
  }
  return { type: 'root', children };
}

/**
 * 块级容器（引用、列表项）的 children 只能是 BlockContent | DefinitionContent。
 * `tiptapToMdast` 返回的 RootContent 里含 `link` 这类行内类型，需要过滤掉。
 */
function blockContentFromTiptap(nodes: readonly TiptapNode[]): BlockContent[] {
  const out: BlockContent[] = [];
  for (const node of nodes) {
    for (const child of tiptapToMdast(node)) {
      if (isBlockContent(child)) out.push(child);
    }
  }
  return out;
}

const INLINE_TYPES = new Set([
  'link',
  'linkReference',
  'text',
  'emphasis',
  'strong',
  'delete',
  'inlineCode',
  'break',
  'image',
  'imageReference',
  'footnoteReference',
  'inlineMath',
  'html',
]);

function isBlockContent(node: RootContent): node is BlockContent {
  return !INLINE_TYPES.has(node.type);
}

function paragraphNode(node: TiptapNode): Paragraph {
  return { type: 'paragraph', children: phrasingFromTiptap(node.content ?? []) };
}

function headingNode(node: TiptapNode): Heading {
  const level = Number(node.attrs?.level ?? 1);
  return {
    type: 'heading',
    depth: (level >= 1 && level <= 6 ? level : 1) as 1 | 2 | 3 | 4 | 5 | 6,
    children: phrasingFromTiptap(node.content ?? []),
  };
}

function blockquoteNode(node: TiptapNode): Blockquote {
  return { type: 'blockquote', children: blockContentFromTiptap(node.content ?? []) };
}

/**
 * 折叠块 → `> [!type]- 标题` 提示块（手册 03）。
 *
 * 类型与 `-`/`+` 存在 `detailsSummary` 的属性上（见 `extensions.ts` 的说明），
 * 展开/收起的 `open` 是视图状态，这里不看它：点开看一眼不该改文件。
 */
function detailsNode(node: TiptapNode): Blockquote {
  const summary = (node.content ?? []).find((child) => child.type === 'detailsSummary');
  const body = (node.content ?? []).find((child) => child.type === 'detailsContent');
  const fold = summary?.attrs?.fold === '+' ? '+' : '-';
  const calloutType =
    typeof summary?.attrs?.calloutType === 'string' && summary.attrs.calloutType
      ? summary.attrs.calloutType
      : 'note';

  return buildFoldableCallout({
    calloutType,
    fold,
    title: phrasingFromTiptap(summary?.content ?? []),
    content: blockContentFromTiptap(body?.content ?? []),
  });
}

function footnoteDefinitionNode(node: TiptapNode): FootnoteDefinition {
  const label = String(node.attrs?.label ?? '1');
  return {
    type: 'footnoteDefinition',
    identifier: label.toLowerCase(),
    label,
    children: blockContentFromTiptap(node.content ?? []),
  };
}

function codeNode(node: TiptapNode): Code {
  const language = node.attrs?.language;
  const value = (node.content ?? []).map((child) => child.text ?? '').join('');
  return {
    type: 'code',
    lang: typeof language === 'string' && language.length > 0 ? language : null,
    value,
  };
}

function listFromTiptap(node: TiptapNode): List {
  const isTask = node.type === 'taskList';
  const ordered = node.type === 'orderedList';

  const items: ListItem[] = (node.content ?? []).map((item) => {
    const children = blockContentFromTiptap(item.content ?? []);
    const listItem: ListItem = {
      type: 'listItem',
      children: children.length > 0 ? children : [{ type: 'paragraph', children: [] }],
    };
    if (isTask) listItem.checked = Boolean(item.attrs?.checked);
    return listItem;
  });

  const list: List = { type: 'list', ordered, children: items };
  if (isTask) {
    list.ordered = false;
    for (const item of items) item.checked ??= false;
  }
  if (ordered) {
    const start = Number(node.attrs?.start ?? 1);
    if (Number.isFinite(start) && start !== 1) list.start = start;
  }
  return list;
}

function tableFromTiptap(node: TiptapNode): Table {
  const rows: TableRow[] = [];
  const align: (('left' | 'right' | 'center' | null) | null)[] = [];
  let headerCells = 0;

  for (const row of node.content ?? []) {
    const cells: TableCell[] = [];
    for (const cell of row.content ?? []) {
      const cellAlign = cell.attrs?.align;
      const normalized =
        cellAlign === 'left' || cellAlign === 'right' || cellAlign === 'center' ? cellAlign : null;
      if (align.length <= cells.length) align.push(normalized);
      cells.push({
        type: 'tableCell',
        children: cellPhrasing(cell),
      });
    }
    if (rows.length === 0) headerCells = cells.length;
    rows.push({ type: 'tableRow', children: cells });
  }

  const table: Table = { type: 'table', align, children: rows };
  void headerCells;
  return table;
}

function cellPhrasing(cell: TiptapNode): Phrasing[] {
  const out: Phrasing[] = [];
  for (const child of cell.content ?? []) {
    if (child.type === 'paragraph') {
      // GFM 单元格只能有一行：多个段落用空格连起来，而不是粘成一团。
      if (out.length > 0) out.push({ type: 'text', value: ' ' });
      out.push(...phrasingFromTiptap(child.content ?? []));
    } else {
      out.push(...inlineFromTiptap(child));
    }
  }
  return out;
}

function phrasingFromTiptap(nodes: readonly TiptapNode[]): Phrasing[] {
  const out: Phrasing[] = [];
  for (const node of nodes) {
    out.push(...inlineFromTiptap(node));
  }
  return out;
}

function inlineFromTiptap(node: TiptapNode): Phrasing[] {
  if (node.type === 'hardBreak') {
    return [{ type: 'break' }];
  }

  if (node.type === 'inlineMath') {
    return [{ type: 'inlineMath', value: String(node.attrs?.latex ?? '') } as Phrasing];
  }

  if (node.type === 'footnoteRef') {
    const label = String(node.attrs?.label ?? '1');
    return [{ type: 'footnoteReference', identifier: label.toLowerCase(), label }];
  }

  if (node.type === 'emoji') {
    // 存成 Unicode 字符而不是 `:短码:`：Obsidian 和其他工具都不认短码。
    const name = String(node.attrs?.name ?? '');
    const found = COMMON_EMOJIS.find((item) => item.name === name);
    return [{ type: 'text', value: found?.emoji ?? `:${name}:` }];
  }

  if (node.type === 'image') {
    const src = String(node.attrs?.src ?? '');
    const alt = node.attrs?.alt;
    // 宽度拼回 Obsidian 语法：`![alt](src|300)`。
    // mdast 的 image 节点没有宽度字段，只能塞进 url——这也是 Obsidian 的做法。
    const width = Number(node.attrs?.width);
    const url = Number.isFinite(width) && width > 0 ? `${src}|${width}` : src;
    return [
      {
        type: 'image',
        url,
        alt: typeof alt === 'string' ? alt : null,
        title: typeof node.attrs?.title === 'string' ? (node.attrs.title as string) : null,
      },
    ];
  }

  if (node.type !== 'text') {
    // 未知行内节点：递归取文本，保住内容。
    const nested = phrasingFromTiptap(node.content ?? []);
    return nested.length > 0 ? nested : [{ type: 'text', value: '' }];
  }

  return applyMarks(node);
}

/** 把 Tiptap marks 转成 mdast 的包裹节点。顺序固定：link 最外，其余由内向外。 */
function applyMarks(node: TiptapNode): Phrasing[] {
  let current: Phrasing = { type: 'text', value: node.text ?? '' };
  const marks = node.marks ?? [];

  const has = (type: string) => marks.some((mark) => mark.type === type);

  if (has('code')) current = { type: 'inlineCode', value: node.text ?? '' };
  if (has('italic')) current = { type: 'emphasis', children: [current as Phrasing] };
  if (has('bold')) current = { type: 'strong', children: [current as Phrasing] };
  if (has('strike')) current = { type: 'delete', children: [current as Phrasing] };

  const link = marks.find((mark) => mark.type === 'link');
  if (link) {
    const href = String(link.attrs?.href ?? '');
    const title = link.attrs?.title;
    current = {
      type: 'link',
      url: href,
      title: typeof title === 'string' ? title : null,
      children: [current as Phrasing],
    };
  }

  return [current];
}
