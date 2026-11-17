/**
 * mdast → Tiptap JSON（正向转换，ADR 0006 第 5 点）。
 *
 * 为什么需要映射层：Markdown 是存储格式，编辑器吃 Tiptap JSON。解析时把每个顶层块
 * 转成 Tiptap 节点，并记下它来自哪一块（`blockIndex`）；保存时只有 `blockIndex` 对应的
 * 块被判为「已编辑」才重新序列化，否则整块用原文切片。
 *
 * 覆盖范围按 04 的「基础块 + 行内」清单：
 * 段落、标题 1–6、引用、有序/无序/任务列表、分割线、代码块、GFM 表格；
 * 粗体、斜体、删除线、行内代码、高亮、链接、上下标、换行；
 * ED-07 补：块级/行内公式、脚注、可折叠提示块（`> [!tip]-`）。
 *
 * **这里产出的每一种节点都必须在 `extensions.ts` 的 schema 里存在**，
 * `tests/schema-valid.test.ts` 用全部 fixture 守着：节点缺失时 Tiptap 会整篇放弃内容，
 * 用户看到空白编辑器，再敲一个字保存就把原文覆盖了。
 *
 * 反向转换（Tiptap → mdast）在 `mapping-reverse.ts`，公共类型在 `mapping-types.ts`。
 */

import type { Blockquote, Content, Parent, PhrasingContent, RootContent } from 'mdast';

import { parseFoldableCallout } from './callout';
import type { MapOptions, MappedDoc, TiptapMark, TiptapNode } from './mapping-types';

export type { MapOptions, MappedDoc, TiptapDoc, TiptapMark, TiptapNode } from './mapping-types';

/** 内部：带来源标记的 Tiptap 节点。 */
interface TracedNode extends TiptapNode {
  __blockIndex?: number;
}

/**
 * mdast 顶层节点 → Tiptap 节点。
 *
 * 一个 mdast 块通常对应一个 Tiptap 节点；`list` 可能带出多个（宽松列表拆项）。
 * 这里保持一一对应，列表内部递归处理，便于块身份追踪。
 */
export function mdastToTiptap(node: RootContent, blockIndex: number): TracedNode[] {
  const traced = (value: TiptapNode): TracedNode => ({ ...value, __blockIndex: blockIndex });

  switch (node.type) {
    case 'yaml':
      // frontmatter 不进编辑器正文；由上层（parseMarkdown）单独保留为不透明块。
      // remark-frontmatter 未接入时这里可能收到 `yaml` 节点，同样跳过。
      return [];

    case 'paragraph':
      return [traced({ type: 'paragraph', content: phrasing(node.children) })];

    case 'heading':
      return [
        traced({
          type: 'heading',
          attrs: { level: node.depth },
          content: phrasing(node.children),
        }),
      ];

    case 'blockquote':
      return [traced(blockquoteNode(node))];

    case 'math':
      // `$$ ... $$` 独占若干行。内容是 LaTeX 原文，不是 Markdown。
      return [traced({ type: 'blockMath', attrs: { latex: node.value } })];

    case 'footnoteDefinition':
      return [
        traced({
          type: 'footnoteDef',
          attrs: { label: node.label ?? node.identifier },
          content: node.children.length > 0 ? blocks(node.children) : [{ type: 'paragraph' }],
        }),
      ];

    case 'list':
      return [traced(listNode(node))];

    case 'code':
      return [
        traced({
          type: 'codeBlock',
          attrs: { language: node.lang ?? null },
          content: node.value ? [{ type: 'text', text: node.value }] : [],
        }),
      ];

    case 'thematicBreak':
      return [traced({ type: 'horizontalRule' })];

    case 'table':
      return [traced(tableNode(node))];

    case 'html':
      // 裸 HTML 按普通段落保留文本，避免丢失；深度支持留给 ED-02 源码模式。
      return [traced({ type: 'paragraph', content: [{ type: 'text', text: node.value }] })];

    case 'definition':
      // 链接定义（`[id]: url`）在编辑器里不显示，但原文切片仍会保留。
      return [];

    default:
      return [];
  }
}

/** 把 mdast 根节点整体转换成 Tiptap 文档。 */
export function mdastToDoc(children: readonly RootContent[], options: MapOptions): MappedDoc {
  const content: TiptapNode[] = [];
  const sourceBlocks: (number | null)[] = [];

  // frontmatter 在 blocks 里占了 index 0，但它不进 mdast 正文（解析前被替换成空白）。
  // 所以正文第一个节点要对应到 frontmatter 之后的块，否则 sourceBlocks 整体错位一格。
  let blockCursor = 0;
  if (options.blocks[blockCursor]?.type === 'frontmatter') blockCursor += 1;

  for (const child of children) {
    const block = options.blocks[blockCursor];
    const blockIndex = block?.index ?? blockCursor;
    const nodes = mdastToTiptap(child, blockIndex);
    blockCursor += 1;
    for (const tracedNode of nodes) {
      const { __blockIndex, ...clean } = tracedNode;
      content.push(clean);
      sourceBlocks.push(__blockIndex ?? null);
    }
  }

  return { doc: { type: 'doc', content }, sourceBlocks };
}

/**
 * 拆出 Obsidian 图片宽度语法。
 *
 * `![x](a.png|300)` → `{ url: 'a.png', width: 300 }`
 * `![x](a.png)`     → `{ url: 'a.png', width: null }`
 *
 * 只在 `|` 后面是纯数字时才拆——`|` 在 URL 里也可能出现（比如查询串）。
 */
export function splitImageWidth(raw: string): { url: string; width: number | null } {
  const match = /^(.*)\|(\d{1,4})$/.exec(raw);
  if (!match) return { url: raw, width: null };
  return { url: match[1] ?? raw, width: Number(match[2]) };
}

/** mdast 行内节点 → Tiptap 行内节点。 */
function phrasing(children: readonly PhrasingContent[]): TiptapNode[] {
  const out: TiptapNode[] = [];

  for (const child of children) {
    switch (child.type) {
      case 'text':
        out.push({ type: 'text', text: child.value });
        break;

      case 'strong':
        out.push(...withMark(phrasing(child.children), { type: 'bold' }));
        break;

      case 'emphasis':
        out.push(...withMark(phrasing(child.children), { type: 'italic' }));
        break;

      case 'delete':
        out.push(...withMark(phrasing(child.children), { type: 'strike' }));
        break;

      case 'inlineCode':
        out.push({ type: 'text', text: child.value, marks: [{ type: 'code' }] });
        break;

      case 'link':
        out.push(
          ...withMark(phrasing(child.children), {
            type: 'link',
            attrs: { href: child.url, title: child.title ?? null },
          }),
        );
        break;

      case 'break':
        out.push({ type: 'hardBreak' });
        break;

      case 'footnoteReference':
        // 标签保持原文大小写：mdast 的 `identifier` 是小写化后的，`label` 才是原样。
        out.push({ type: 'footnoteRef', attrs: { label: child.label ?? child.identifier } });
        break;

      case 'inlineMath':
        out.push({ type: 'inlineMath', attrs: { latex: child.value } });
        break;

      case 'image': {
        // Obsidian 的图片宽度语法：`![alt](src|300)`。
        // mdast 把整串当 url，这里拆出 `|宽度` 并存成 `width` 属性。
        const { url, width } = splitImageWidth(child.url);
        out.push({
          type: 'image',
          attrs: {
            src: url,
            alt: child.alt ?? null,
            title: child.title ?? null,
            width,
          },
        });
        break;
      }

      case 'html':
        out.push({ type: 'text', text: child.value });
        break;

      default:
        break;
    }
  }

  return out;
}

/**
 * 引用块：带 `-`/`+` 的提示块变成折叠块，其余仍是引用。
 *
 * 折叠块的标题是纯文本（`detailsSummary` 的内容规则是 `text*`），标题里若有公式、图片等
 * 行内节点，退化成它们的文字形式，而不是产出违反 schema 的节点。
 */
function blockquoteNode(node: Blockquote): TiptapNode {
  const callout = parseFoldableCallout(node);
  if (!callout) return { type: 'blockquote', content: blocks(node.children) };

  const body: TiptapNode[] = [];
  if (callout.firstParagraph.length > 0) {
    body.push({ type: 'paragraph', content: phrasing(callout.firstParagraph) });
  }
  body.push(...blocks(callout.rest));

  return {
    type: 'details',
    attrs: { open: callout.fold === '+' },
    content: [
      {
        type: 'detailsSummary',
        attrs: { calloutType: callout.calloutType, fold: callout.fold },
        content: textOnly(phrasing(callout.title)),
      },
      { type: 'detailsContent', content: body.length > 0 ? body : [{ type: 'paragraph' }] },
    ],
  };
}

/** 把行内节点压平成文本节点（保留 marks），给只允许文本的位置用。 */
function textOnly(nodes: readonly TiptapNode[]): TiptapNode[] {
  const out: TiptapNode[] = [];
  for (const node of nodes) {
    if (node.type === 'text') out.push(node);
    else if (node.type === 'inlineMath') {
      out.push({ type: 'text', text: `$${String(node.attrs?.latex ?? '')}$` });
    } else if (node.type === 'footnoteRef') {
      out.push({ type: 'text', text: `[^${String(node.attrs?.label ?? '')}]` });
    } else if (node.type === 'image') {
      out.push({ type: 'text', text: String(node.attrs?.alt ?? '') });
    }
  }
  return out;
}

/** 给一批行内节点追加一个 mark；合并同类型 mark，避免重复。 */
function withMark(nodes: TiptapNode[], mark: TiptapMark): TiptapNode[] {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    const marks = node.marks ?? [];
    if (marks.some((existing) => existing.type === mark.type)) return node;
    return { ...node, marks: [...marks, mark] };
  });
}

/** 块级子节点（引用、列表项内部）。 */
function blocks(children: readonly RootContent[] | readonly (Content | Parent)[]): TiptapNode[] {
  const out: TiptapNode[] = [];
  for (const child of children as readonly RootContent[]) {
    out.push(...mdastToTiptap(child, -1).map(stripTrace));
  }
  return out;
}

function stripTrace(node: TracedNode): TiptapNode {
  const { __blockIndex, ...rest } = node;
  void __blockIndex;
  return rest;
}

/** 列表：区分有序/无序/任务列表。 */
function listNode(node: RootContent & { type: 'list' }): TiptapNode {
  const isTask = node.children.some(
    (item) => item.type === 'listItem' && typeof item.checked === 'boolean',
  );

  if (isTask) {
    return {
      type: 'taskList',
      content: node.children.map((item) => ({
        type: 'taskItem',
        attrs: { checked: item.type === 'listItem' ? (item.checked ?? false) : false },
        content: item.children.length > 0 ? blocks(item.children) : [{ type: 'paragraph' }],
      })),
    };
  }

  const type = node.ordered ? 'orderedList' : 'bulletList';
  return {
    type,
    attrs: node.ordered ? { start: node.start ?? 1 } : undefined,
    content: node.children.map((item) => ({
      type: 'listItem',
      content: item.children.length > 0 ? blocks(item.children) : [{ type: 'paragraph' }],
    })),
  };
}

/** GFM 表格：首行作表头，单元格按对齐方式写 attrs。 */
function tableNode(node: RootContent & { type: 'table' }): TiptapNode {
  const [head, ...body] = node.children;
  const rows: TiptapNode[] = [];

  const toRow = (row: NonNullable<typeof head>, isHeader: boolean): TiptapNode => ({
    type: 'tableRow',
    content: row.children.map((cell, columnIndex) => ({
      type: isHeader ? 'tableHeader' : 'tableCell',
      attrs: { align: node.align?.[columnIndex] ?? null },
      content:
        cell.children.length > 0 ? [paragraphFromCell(cell.children)] : [{ type: 'paragraph' }],
    })),
  });

  if (head) rows.push(toRow(head, true));
  for (const row of body) rows.push(toRow(row, false));

  return { type: 'table', content: rows };
}

function paragraphFromCell(children: readonly PhrasingContent[]): TiptapNode {
  return { type: 'paragraph', content: phrasing(children) };
}
