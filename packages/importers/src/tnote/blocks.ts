/**
 * `.tnote` 块级节点的 Markdown 渲染（IMP-03）。
 *
 * 遍历顺序即图片序号顺序：`renderTnote` 一次渲染同时产出 Markdown 与图片引用列表，
 * 计划阶段与执行阶段各渲染一次，得到的列表必然一致（纯函数、无随机）。
 * 这样不需要另写一个「独立遍历器」去数图片——两套遍历迟早会错位。
 */

import { createContext, escapeBlockStart, escapeText, renderInline, warnOnce } from './inline';
import type { RenderContext } from './inline';
import type { TnoteAssetRef, TnoteDoc, TnoteNode } from './types';

/** 渲染结果。 */
export interface RenderResult {
  markdown: string;
  assets: TnoteAssetRef[];
  warnings: string[];
}

/** 渲染选项。 */
export interface RenderOptions {
  /** 图片 `src` 改写；返回 `null` 表示保留原值。 */
  imageSrc?: (ref: TnoteAssetRef) => string | null;
}

/**
 * 把 `.tnote` 文档渲染成 Markdown。
 *
 * 空文档返回空字符串（调用方据此决定是否跳过该文件），不抛错。
 */
export function renderTnote(doc: TnoteDoc, options: RenderOptions = {}): RenderResult {
  const ctx = createContext(options.imageSrc);
  const blocks = renderBlocks(doc.content, ctx);
  const markdown = blocks
    .join('\n\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

  return {
    markdown: markdown === '' ? '' : `${markdown}\n`,
    assets: ctx.assets,
    warnings: ctx.warnings,
  };
}

/** 渲染一串块，返回非空块。 */
function renderBlocks(nodes: readonly TnoteNode[] | undefined, ctx: RenderContext): string[] {
  if (!nodes) return [];
  const out: string[] = [];
  for (const node of nodes) {
    const rendered = renderBlock(node, ctx);
    if (rendered !== '') out.push(rendered);
  }
  return out;
}

function renderBlock(node: TnoteNode, ctx: RenderContext): string {
  switch (node.type) {
    case 'paragraph': {
      const text = renderInline(node.content, ctx).trim();
      // 空段落不产出空行——旧文档里大量空的 `paragraph` 节点，留着会把全文撑开。
      return text;
    }

    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1) || 1, 1), 6);
      const text = renderInline(node.content, ctx).trim();
      return text === '' ? '' : `${'#'.repeat(level)} ${text}`;
    }

    case 'blockquote': {
      const inner = renderBlocks(node.content, ctx).join('\n\n');
      if (inner === '') return '';
      return inner
        .split('\n')
        .map((line) => (line === '' ? '>' : `> ${line}`))
        .join('\n');
    }

    case 'bulletList':
      return renderList(node, ctx, false);

    case 'orderedList':
      return renderList(node, ctx, true);

    case 'taskList':
      return renderTaskList(node, ctx);

    case 'codeBlock': {
      const language = String(node.attrs?.language ?? '');
      const code = (node.content ?? []).map((child) => child.text ?? '').join('');
      return wrapFence(code, language);
    }

    case 'horizontalRule':
      return '---';

    case 'image':
      // 独占一段的图片（旧版把图片当块级节点插）。
      return renderInline([node], ctx);

    case 'blockMath':
    case 'mathBlock': {
      const latex = String(node.attrs?.latex ?? '').trim();
      return latex === '' ? '' : `$$\n${latex}\n$$`;
    }

    case 'table':
      return renderTable(node, ctx);

    case 'details':
      return renderDetails(node, ctx);

    case 'draggableItem': {
      // 旧版最外层的拖拽包裹节点，本身没有语义，直接摊平。
      const inner = renderBlocks(node.content, ctx).join('\n\n');
      return inner;
    }

    case 'AISuggestionInline':
      return renderInline([node], ctx);

    default: {
      // 未知块：递归渲染内部块，保住内容。
      if (node.content && node.content.length > 0) {
        warnOnce(ctx, `block:${node.type}`, `未知块节点 ${node.type}，已摊平为普通内容`);
        return renderBlocks(node.content, ctx).join('\n\n');
      }
      if (typeof node.text === 'string' && node.text !== '') {
        warnOnce(ctx, `block:${node.type}`, `未知块节点 ${node.type}，已按纯文本保留`);
        return escapeBlockStart(escapeText(node.text));
      }
      warnOnce(ctx, `block:${node.type}`, `未知块节点 ${node.type}，内容为空已跳过`);
      return '';
    }
  }
}

/**
 * 列表渲染。
 *
 * 缩进固定 2 空格（`- 甲` 的 `- ` 正好 2 字符），这样嵌套列表在源码模式里
 * 和常见 Markdown 写法一致；有序列表的编号从 `attrs.start` 起算。
 */
function renderList(node: TnoteNode, ctx: RenderContext, ordered: boolean): string {
  const start = ordered ? Number(node.attrs?.start ?? 1) || 1 : 1;
  const lines: string[] = [];

  let index = 0;
  for (const item of node.content ?? []) {
    if (item.type !== 'listItem' && item.type !== 'taskItem') {
      // 宽松内容（旧版列表项里偶尔直接挂文本），按一项处理。
      const text = renderInline([item], ctx).trim();
      if (text !== '') lines.push(prefix(ordered ? `${start + index}.` : '-', text));
      index += 1;
      continue;
    }
    const marker = ordered ? `${start + index}.` : '-';
    lines.push(renderListItem(item, ctx, marker));
    index += 1;
  }

  return lines.filter((line) => line !== '').join('\n');
}

/** 单个列表项：首行接 marker，后续行缩进对齐。 */
function renderListItem(item: TnoteNode, ctx: RenderContext, marker: string): string {
  const children = item.content ?? [];
  const inlineOnly = children.every((child) => child.type === 'text' || child.marks !== undefined);

  if (inlineOnly && children.length > 0) {
    return prefix(marker, renderInline(children, ctx).trim());
  }

  const parts: string[] = [];
  for (const child of children) {
    if (child.type === 'paragraph') {
      const text = renderInline(child.content, ctx).trim();
      if (text !== '') parts.push(text);
      continue;
    }
    const nested = renderBlock(child, ctx);
    if (nested !== '') parts.push(nested);
  }

  if (parts.length === 0) return '';
  // 首段接在 marker 后面，其余段落缩进后另起。
  const [first, ...rest] = parts;
  const head = prefix(marker, first!);
  if (rest.length === 0) return head;
  return [head, ...rest.map((part) => indent(part, marker.length + 1))].join('\n');
}

/** 任务列表：`- [ ]` / `- [x]`。 */
function renderTaskList(node: TnoteNode, ctx: RenderContext): string {
  const lines: string[] = [];
  for (const item of node.content ?? []) {
    const checked = item.attrs?.checked === true;
    const box = checked ? '- [x]' : '- [ ]';
    const children = item.content ?? [];
    const texts: string[] = [];
    for (const child of children) {
      const rendered =
        child.type === 'paragraph' ? renderInline(child.content, ctx) : renderBlock(child, ctx);
      if (rendered.trim() !== '') texts.push(rendered.trim());
    }
    if (texts.length === 0) continue;
    const [first, ...rest] = texts;
    const head = prefix(box, first!);
    lines.push(
      rest.length === 0 ? head : [head, ...rest.map((part) => indent(part, 4))].join('\n'),
    );
  }
  return lines.join('\n');
}

/** 表格：首行为表头，按列宽对齐到统一列数。 */
function renderTable(node: TnoteNode, ctx: RenderContext): string {
  const rows = (node.content ?? []).filter((row) => row.type === 'tableRow');
  if (rows.length === 0) return '';

  const matrix = rows.map((row) => (row.content ?? []).map((cell) => cellText(cell, ctx)));
  const columns = Math.max(...matrix.map((cells) => cells.length));
  if (columns === 0) return '';

  const header = matrix[0]!;
  const lines = [rowLine(header, columns), separatorLine(matrix, columns)];
  for (const cells of matrix.slice(1)) lines.push(rowLine(cells, columns));
  return lines.join('\n');
}

function cellText(cell: TnoteNode, ctx: RenderContext): string {
  const parts: string[] = [];
  for (const child of cell.content ?? []) {
    const rendered =
      child.type === 'paragraph' ? renderInline(child.content, ctx) : renderBlock(child, ctx);
    if (rendered.trim() !== '') parts.push(rendered.trim());
  }
  // 单元格里不能有真换行；竖线会拆列，必须转义。
  return parts.join(' ').replace(/\n/g, ' ').replace(/\|/g, '\\|');
}

function rowLine(cells: string[], columns: number): string {
  const padded = [...cells];
  while (padded.length < columns) padded.push('');
  return `| ${padded.join(' | ')} |`;
}

/** 对齐行：旧版表格没有对齐信息，统一用 `---`（不写冒号，交给用户后来改）。 */
function separatorLine(matrix: string[][], columns: number): string {
  void matrix;
  return `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`;
}

/**
 * 折叠块（旧版 Pro 的 details）。
 *
 * 旧版是把 summary + 内容一起塞进 `details` 节点；新仓库用 Obsidian 的
 * callout 语法表达：`> [!note]- 标题` + 引用内容。选 callout 而不是原样保留
 * `<details>` HTML，因为新编辑器的 Details 扩展不解析 HTML，HTML 会变成纯文本。
 */
function renderDetails(node: TnoteNode, ctx: RenderContext): string {
  const children = node.content ?? [];
  const summary = children.find((child) => child.type === 'detailsSummary');
  const title = summary ? renderInline(summary.content, ctx).trim() : '';
  const body = children
    .filter((child) => child.type !== 'detailsSummary')
    .map((child) => renderBlock(child, ctx))
    .filter((part) => part !== '')
    .join('\n\n');

  const head = `> [!note]- ${title === '' ? '折叠内容' : title}`;
  if (body === '') return head;
  const quoted = body
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
  return `${head}\n${quoted}`;
}

/** 代码围栏：内容里有 ``` 时自动加长围栏。 */
export function wrapFence(code: string, language: string): string {
  let longest = 0;
  for (const match of code.match(/^`{3,}/gm) ?? []) longest = Math.max(longest, match.length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const body = code.endsWith('\n') ? code.slice(0, -1) : code;
  return `${fence}${language}\n${body}\n${fence}`;
}

/** 给首行加 marker，空内容也要保留 marker（否则列表项消失）。 */
function prefix(marker: string, text: string): string {
  if (text === '') return marker;
  const [first, ...rest] = text.split('\n');
  const head = `${marker} ${first}`;
  if (rest.length === 0) return head;
  return [head, ...rest.map((line) => indent(line, marker.length + 1))].join('\n');
}

/** 每行加缩进（保留空行）。 */
function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line === '' ? '' : `${pad}${line}`))
    .join('\n');
}
