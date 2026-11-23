import { parseHtml, type HtmlNode } from './html-parse';

const omitted = new Set([
  'head',
  'header',
  'footer',
  'nav',
  'aside',
  'form',
  'template',
  'button',
  'dialog',
]);
const blocks = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'li',
  'br',
  'tr',
  'blockquote',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

function find(root: HtmlNode, match: (node: HtmlNode) => boolean): HtmlNode | undefined {
  const pending = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (match(node)) return node;
    for (let index = node.children.length - 1; index >= 0; index--) {
      const child = node.children[index];
      if (child) pending.push(child);
    }
  }
  return undefined;
}

function collect(root: HtmlNode, ceiling: number): string {
  const pending = [root];
  const parts: string[] = [];
  let length = 0;
  while (pending.length && length <= ceiling) {
    const node = pending.pop()!;
    if (
      omitted.has(node.tag) ||
      Object.hasOwn(node.attrs, 'hidden') ||
      node.attrs['aria-hidden'] === 'true'
    )
      continue;
    if (blocks.has(node.tag)) parts.push('\n');
    if (node.text) {
      const text = node.text.replace(/\s+/g, ' ');
      parts.push(text);
      length += text.length;
    }
    for (let index = node.children.length - 1; index >= 0; index--) {
      const child = node.children[index];
      if (child) pending.push(child);
    }
  }
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n\n')
    .trim();
}

/** Extracts text without interpreting scripts or loading page resources. */
export function publicPageText(html: string, limit: number) {
  const tree = parseHtml(html, { depth: 128, tagLength: 32_768 });
  const titleNode = find(tree, (node) => node.tag === 'title');
  const title = titleNode ? collect(titleNode, 200).slice(0, 200) : '';
  const timeNode = find(
    tree,
    (node) =>
      (node.tag === 'meta' && node.attrs.property === 'article:published_time') ||
      (['meta', 'time'].includes(node.tag) && node.attrs.itemprop === 'datePublished'),
  );
  const date = (timeNode?.attrs.content ?? timeNode?.attrs.datetime ?? '').trim();
  const publishedAt =
    /^\d{4}-\d{2}-\d{2}(?:T[\d:.+-]+Z?)?$/.test(date) && date.length <= 48 ? date : undefined;
  const article = find(tree, (node) => node.tag === 'article');
  const main = find(tree, (node) => node.tag === 'main');
  const primary = article ? collect(article, limit) : '';
  const body = primary.length >= 100 ? primary : collect(main ?? tree, limit);
  return {
    title,
    publishedAt,
    text: (body || primary).slice(0, limit),
    truncated: (body || primary).length > limit,
  };
}
