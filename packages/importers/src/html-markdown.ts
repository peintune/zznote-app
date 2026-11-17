/**
 * 树 → Markdown（IMP-02）。
 *
 * 两遍里的第二遍。为什么自写而不引 `turndown`：
 * - 依赖方向规则里 `importers` 只能依赖 `core`/`shared`；
 * - 更实际的理由：turndown 的默认输出风格与本项目不一致（它把 `<br>` 转两个空格、
 *   把列表缩进写成 3 空格），而我们需要的是**能通过 ED-01 保真管线的 Markdown**。
 *
 * 只处理笔记场景真正会遇到的标签。未知标签**保留其文字内容**，绝不静默丢内容。
 */

import { decodeEntities, parseHtml, type HtmlNode } from './html-parse';

/** 树 → Markdown。 */
export function htmlToMarkdown(html: string): string {
  const tree = parseHtml(html);
  const lines = renderChildren(tree.children, 0);
  return cleanup(lines);
}

/** 渲染一组子节点，返回行数组。 */
function renderChildren(nodes: HtmlNode[], depth: number): string[] {
  const out: string[] = [];

  for (const node of nodes) {
    if (node.tag === '#text') {
      const text = collapseWhitespace(node.text ?? '');
      if (text !== '') out.push(text);
      continue;
    }

    const rendered = renderNode(node, depth);
    if (rendered.length > 0) out.push(...rendered);
  }

  return out;
}

/** 渲染单个节点。 */
function renderNode(node: HtmlNode, depth: number): string[] {
  switch (node.tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(node.tag[1]);
      const text = inline(node).trim();
      return text === '' ? [] : [`${'#'.repeat(level)} ${text}`, ''];
    }

    case 'p': {
      const text = inline(node).trim();
      return text === '' ? [] : [text, ''];
    }

    case 'br':
      // Markdown 的硬换行是两个空格 + 换行。这里用行内标记，由 inline 处理。
      return [''];

    case 'hr':
      return ['---', ''];

    case 'blockquote': {
      const inner = cleanup(renderChildren(node.children, depth + 1));
      if (inner === '') return [];
      // 每行加 `> `；空行保持 `>` 以维持引用块连续。
      const quoted = inner
        .split('\n')
        .map((line) => (line === '' ? '>' : `> ${line}`))
        .join('\n');
      return [quoted, ''];
    }

    case 'ul':
    case 'ol':
      return [...renderList(node, depth, node.tag === 'ol'), ''];

    case 'pre':
      return [...renderCodeBlock(node), ''];

    case 'table':
      return [...renderTable(node), ''];

    case 'img':
      return [`![${node.attrs['alt'] ?? ''}](${node.attrs['src'] ?? ''})`];

    case 'a':
      // 块级 `<a>` 极少见（正常都在段落里，由 `inline` 处理）。
      // 这里只取文字，避免生成孤立的链接行。
      return [inline(node).trim()].filter((text) => text !== '');

    case 'div':
    case 'section':
    case 'article':
    case 'main':
    case 'header':
    case 'footer':
    case 'aside':
    case 'figure':
    case 'figcaption':
    case 'nav':
    case 'form':
    case 'fieldset':
    case 'dl':
    case 'address': {
      // 容器：递归，内容当成块。
      const inner = renderChildren(node.children, depth);
      return inner.length > 0 ? [...inner, ''] : [];
    }

    case 'dd':
    case 'dt': {
      const text = inline(node).trim();
      return text === '' ? [] : [text, ''];
    }

    default: {
      // 未知标签：保留内部内容（不退化成纯文本，否则内嵌的 `<strong>` 会丢）。
      const inner = renderChildren(node.children, depth);
      return inner.length > 0 ? [...inner, ''] : [];
    }
  }
}

/** 渲染列表。 */
function renderList(node: HtmlNode, depth: number, ordered: boolean): string[] {
  const indent = '  '.repeat(depth);
  const out: string[] = [];
  let index = 1;

  for (const item of node.children) {
    if (item.tag !== 'li') continue;

    // 任务列表：`<li><input type="checkbox" checked>`。
    const checkbox = findCheckbox(item);
    const marker = checkbox ? `- [${checkbox.checked ? 'x' : ' '}]` : ordered ? `${index}.` : '-';

    // `li` 的内容：把第一个段落当首行，其余块缩进到子级。
    // 任务列表的 `<input>` 要剔除，否则会多出一个空格。
    const content = checkbox
      ? item.children.filter(
          (child) => !(child.tag === 'input' && child.attrs['type'] === 'checkbox'),
        )
      : item.children;
    const blocks = renderChildren(content, 0);
    const first = blocks[0] ?? '';
    // 内容开头可能残留空格（checkbox 被剔除后留下的），压掉避免 `- [x]  完成`。
    out.push(`${indent}${marker} ${first.trimStart()}`.trimEnd());

    for (const block of blocks.slice(1)) {
      if (block === '') continue;
      out.push(`${indent}  ${block}`);
    }

    index += 1;
  }

  return out;
}

/** 在列表项里找 checkbox。 */
function findCheckbox(node: HtmlNode): { checked: boolean } | null {
  for (const child of node.children) {
    if (child.tag === 'input' && child.attrs['type'] === 'checkbox') {
      // `checked` 是无值属性，解析后 `attrs['checked'] === ''`，
      // 因此必须用 `in` 判断而**不能**用真值判断（`''` 是 falsy）。
      return { checked: 'checked' in child.attrs };
    }
    const nested = findCheckbox(child);
    if (nested) return nested;
  }
  return null;
}

/** 渲染代码块：保留原始换行与缩进。 */
function renderCodeBlock(node: HtmlNode): string[] {
  // `<pre><code class="language-js">` 里取语言。
  const code = node.children.find((child) => child.tag === 'code') ?? node;
  const raw = rawText(code);
  const className = code.attrs['class'] ?? '';
  const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? '';

  // 内容以 ``` 开头时需要更长的围栏，避免提前闭合。
  const fence = raw.includes('```') ? '````' : '```';
  return [`${fence}${lang}`, raw.replace(/\n$/, ''), fence];
}

/** 取节点的原始文本（不折叠空白）。 */
function rawText(node: HtmlNode): string {
  if (node.tag === '#text') return node.text ?? '';
  return node.children.map(rawText).join('');
}

/** 渲染表格。 */
function renderTable(node: HtmlNode): string[] {
  const rows: string[][] = [];

  const collect = (current: HtmlNode): void => {
    for (const child of current.children) {
      if (child.tag === 'tr') {
        rows.push(
          child.children
            .filter((cell) => cell.tag === 'td' || cell.tag === 'th')
            .map((cell) => inline(cell).trim().replace(/\|/g, '\\|')),
        );
        continue;
      }
      if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') {
        collect(child);
      }
    }
  };

  collect(node);

  if (rows.length === 0) return [];

  const columns = Math.max(...rows.map((row) => row.length));
  const pad = (row: string[]): string[] => {
    const copy = [...row];
    while (copy.length < columns) copy.push('');
    return copy;
  };

  const [head, ...body] = rows;
  const out = [
    `| ${pad(head!).join(' | ')} |`,
    `| ${pad(head!)
      .map(() => '---')
      .join(' | ')} |`,
  ];
  for (const row of body) out.push(`| ${pad(row).join(' | ')} |`);
  return out;
}

/** 行内渲染：把节点树压成一行 Markdown。 */
function inline(node: HtmlNode): string {
  if (node.tag === '#text') return collapseWhitespace(node.text ?? '');

  const children = (): string => node.children.map(inline).join('');

  switch (node.tag) {
    case 'strong':
    case 'b': {
      const text = children().trim();
      return text === '' ? '' : `**${text}**`;
    }

    case 'em':
    case 'i': {
      const text = children().trim();
      return text === '' ? '' : `*${text}*`;
    }

    case 'del':
    case 's':
    case 'strike': {
      const text = children().trim();
      return text === '' ? '' : `~~${text}~~`;
    }

    case 'code': {
      const text = rawText(node);
      // 内容含反引号时用双反引号包裹。
      const fence = text.includes('`') ? '``' : '`';
      return `${fence}${text}${fence}`;
    }

    case 'a': {
      const text = children().trim();
      const href = node.attrs['href'] ?? '';
      if (href === '') return text;
      // 空文字时用 href 当文字，避免生成 `[](url)`。
      return `[${text || href}](${href})`;
    }

    case 'img':
      return `![${node.attrs['alt'] ?? ''}](${node.attrs['src'] ?? ''})`;

    case 'br':
      // 硬换行：两个空格 + 换行。这里用私用区字符占位（U+E000），
      // 最后统一替换——用 `\u0000` 会触发 `no-control-regex`，且控制字符在
      // 字符串处理里容易被意外截断。
      return '\uE000BR\uE000';

    default:
      return children();
  }
}

/** 折叠空白（HTML 里连续的空白等价于一个空格）。 */
function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** 收尾清理：压缩多余空行、还原硬换行、去首尾空白。 */
function cleanup(lines: string[]): string {
  const joined = lines.join('\n');

  return (
    joined
      .replace(/\uE000BR\uE000/g, '  \n')
      // 三个以上连续换行压成两个（Markdown 的段落分隔）。
      .replace(/\n{3,}/g, '\n\n')
      // 行尾空格（除了硬换行的两个空格）去掉。
      .replace(/[ \t]+$/gm, (match) => (match === '  ' ? match : ''))
      .trim()
  );
}

/** 从 `<head>` 里取 `<title>`。 */
export function htmlTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? decodeEntities(match[1] ?? '').trim() : '';
}

/** 取 `_files` 目录里的图片、按文件名建索引（网页另存为的资源目录）。 */
export function rewriteLocalImages(
  markdown: string,
  available: Set<string>,
): {
  content: string;
  rewritten: number;
} {
  let rewritten = 0;
  const content = markdown.replace(
    /(!\[[^\]]*\]\()([^)]+)(\))/g,
    (whole, prefix, src: string, suffix) => {
      // 只处理本地的、`_files` 目录里的引用。
      if (/^(?:https?:|data:)/i.test(src)) return whole;
      const name = src.split('/').pop() ?? src;
      if (!available.has(name)) return whole;
      rewritten += 1;
      return `${prefix}${name}${suffix}`;
    },
  );

  return { content, rewritten };
}
