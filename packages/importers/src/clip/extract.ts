/**
 * 正文提取（IMP-05）：从整页 HTML 里找出「正文那一块」。
 *
 * ## 为什么不引 `@mozilla/readability`
 *
 * 它依赖 `jsdom`（几十 MB、要装原生模块的替代实现），而本仓的 HTML 解析器是手写的
 * 轻量 tokenizer（IMP-02）。为了一个「挑出正文」的功能引入整套 DOM 实现不划算。
 *
 * 这里用的是 Readability 的核心思路的**简化版**：按「文本密度」给区块打分，
 * 选分数最高的那一块。这个方法对博客/新闻/公众号这些主流页面足够，
 * 对高度依赖 JS 渲染的 SPA 会失败——那种情况本来也需要浏览器渲染，
 * 不是纯算法能解决的。
 *
 * ## 打分规则
 *
 * - 段落文字越多、越像正文，分越高；
 * - `article` / `main` 标签加分（语义标签是强信号）；
 * - `nav` / `aside` / `footer` / `header` / 侧栏 / 评论这类容器减分；
 * - 链接密度高的块减分（导航栏、目录、相关推荐都是链接堆）；
 * - 代码块加分（技术博客的正文常含大段代码）。
 */

import { parseHtml, type HtmlNode } from '../html-parse';

/** 提取结果。 */
export interface ExtractResult {
  /** 正文 HTML（仍是 HTML，交给 `convertHtml` 转 Markdown）。 */
  html: string;
  /** 页面标题（`<title>` 或 `<h1>`）。 */
  title: string;
  /** 提取器的置信度（0–1）。低于 0.3 说明这页很可能不是文章页。 */
  confidence: number;
}

/** 整块丢弃的容器（连内容也不要）。 */
const DROP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'form',
  'nav',
  'aside',
  'footer',
  'header',
  'button',
  'select',
  'textarea',
]);

/** 减分容器的 class/id 关键词（侧栏、评论、分享、推荐…）。 */
const NEGATIVE_PATTERN =
  /comment|sidebar|footer|header|nav|menu|share|related|recommend|advert|promo|banner|breadcrumb|pagination|social|subscribe|popup|modal|toolbar/i;

/** 加分容器的 class/id 关键词。 */
const POSITIVE_PATTERN = /article|content|post|entry|main|body|markdown|rich_media|story|text/i;

/**
 * 从整页 HTML 里提取正文。
 *
 * 返回的 `html` 是一个**新的** HTML 片段（不是原文档），
 * 由最高分节点的内容重建，因此去掉了导航与侧栏。
 */
export function extractArticle(html: string): ExtractResult {
  const root = parseHtml(html);
  const title = findTitle(root);

  const best = findBestBlock(root);
  if (!best) {
    return { html: '', title, confidence: 0 };
  }

  const content = serialize(best.node);
  // 置信度：文本量足够 + 分数明显领先，才算「像文章」。
  const textLength = textOf(best.node).length;
  const confidence = scoreConfidence(textLength, best.score, best.runnerUpScore);

  return { html: content, title, confidence };
}

/** 候选块的打分结果。 */
interface Scored {
  node: HtmlNode;
  score: number;
  runnerUpScore: number;
}

/**
 * 找分数最高的块。
 *
 * 要求候选**自身文本量**超过一个下限：否则最深的那个 `<p>` 永远得分最高
 * （它没有子块分摊，密度最高），结果只提取出一段。
 */
function findBestBlock(root: HtmlNode): Scored | null {
  const candidates: { node: HtmlNode; score: number; ownText: number }[] = [];

  const walk = (node: HtmlNode): void => {
    if (DROP_TAGS.has(node.tag)) return;

    const ownText = directText(node);
    const totalText = textOf(node).length;
    /**
     * 候选门槛看**整个子树**的文本量，不是直接文本。
     *
     * 只看直接文本会让 `<article>`（本身没有文字，文字都在 `<p>` 里）永远进不了候选，
     * 于是选中那个最长的 `<p>`、丢掉标题与图片（单测抓到的）。
     * 而打分仍只看自己那一份（`ownText`），避免父节点天然占优。
     */
    if (totalText >= 40) {
      candidates.push({ node, score: scoreNode(node, ownText), ownText: totalText });
    }
    for (const child of node.children) walk(child);
  };
  walk(root);

  if (candidates.length === 0) return null;

  /**
   * 选「分数最高且不被某个更高分后代完全包含」的节点。
   *
   * 单纯取最高分有个结构性缺陷：**最深的那个 `<p>` 永远分数最高**
   * （它没有子块分摊文本密度），于是 `<article>` 里的标题与图片全被丢掉
   * （单测抓到：剪出来的笔记既没标题也没图）。
   *
   * 所以这里改成「如果某个候选是另一个候选的祖先，且后者分数没有明显更高（< 1.3 倍），
   * 就选祖先」——保留容器的结构。
   */
  const sorted = [...candidates].sort((left, right) => right.score - left.score);
  const top = sorted[0]!;
  const ancestor = sorted.find(
    (item) => item !== top && contains(item.node, top.node) && item.score * 1.3 >= top.score,
  );

  const chosen = ancestor?.node ?? top.node;
  const refined = refine(chosen);
  const chosenScore = ancestor?.score ?? top.score;
  return {
    node: refined,
    score: chosenScore,
    runnerUpScore:
      sorted.find((item) => item.node !== chosen && item.node !== top.node)?.score ?? 0,
  };
}

/**
 * 若选中的是「容器型」节点（`div`/`body`/`section`）且某个子节点占了绝大部分文本，
 * 就用那个子节点。避免把整页当正文。
 *
 * ## 为什么还要看 `hasRichContent`
 *
 * 第一版只按「文本占比 > 80%」下钻，结果 `<article>` 里有 `h1` + 一个带 `<img>` 的
 * `<p>` + 一大段正文 `<p>` 时，会钻到**那个最长的 `<p>`**，把标题与图片全丢掉
 * （单测抓到的：剪出来的笔记既没标题也没图）。
 *
 * 所以下钻前要确认容器**自身没有值得保留的内容**——有标题、图片、代码块时就不再钻。
 */
function refine(node: HtmlNode): HtmlNode {
  if (!['div', 'body', 'section', 'article', 'main'].includes(node.tag)) return node;
  if (hasRichContent(node)) return node;

  const total = textOf(node).length;
  if (total === 0) return node;

  let bestChild: HtmlNode | null = null;
  let bestLength = 0;
  for (const child of node.children) {
    const length = textOf(child).length;
    if (length > bestLength) {
      bestLength = length;
      bestChild = child;
    }
  }

  if (bestChild && bestLength / total > 0.8 && bestLength > 200) return refine(bestChild);
  return node;
}

/** `ancestor` 是否包含 `descendant`（同一棵树里的祖先判断）。 */
function contains(ancestor: HtmlNode, descendant: HtmlNode): boolean {
  if (ancestor === descendant) return false;
  const stack: HtmlNode[] = [...ancestor.children];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === descendant) return true;
    stack.push(...current.children);
  }
  return false;
}

/** 节点自身是否含「必须保留」的结构：标题、图片、代码块、列表、表格。 */
function hasRichContent(node: HtmlNode): boolean {
  const RICH = new Set(['h1', 'h2', 'h3', 'img', 'pre', 'table', 'ul', 'ol', 'blockquote']);
  const walk = (current: HtmlNode): boolean => {
    if (RICH.has(current.tag)) return true;
    // 只向下看一层：更深的结构属于某个子块，由那个子块自己决定要不要保留。
    return false;
  };

  // 检查直接子节点与它们的直接子节点（图片常在 `<p><img></p>` 里）。
  for (const child of node.children) {
    if (walk(child)) return true;
    for (const grandChild of child.children) {
      if (walk(grandChild)) return true;
    }
  }
  return false;
}

/** 给一个节点打分（只算「自身文本」，不递归子块，避免父节点天然占优）。 */
function scoreNode(node: HtmlNode, ownText: number): number {
  let score = ownText / 25;

  // 语义标签加分。
  if (node.tag === 'article' || node.tag === 'main') score += 20;
  if (node.tag === 'pre' || node.tag === 'code') score += 5;

  // class/id 信号。
  const signature = `${node.attrs['class'] ?? ''} ${node.attrs['id'] ?? ''}`;
  if (signature !== '') {
    if (NEGATIVE_PATTERN.test(signature)) score -= 25;
    if (POSITIVE_PATTERN.test(signature)) score += 15;
  }

  // 链接密度惩罚：导航与目录都是链接堆。
  const text = textOf(node);
  if (text.length > 0) {
    const linkText = linkTextLength(node);
    const density = linkText / text.length;
    if (density > 0.5) score -= 20 * density;
  }

  return score;
}

/** 置信度：文本量 + 与第二名的差距，两者都达标才算「像文章」。 */
function scoreConfidence(textLength: number, score: number, runnerUp: number): number {
  const volume = Math.min(1, textLength / 500);
  // 领先程度：第二名越接近，越可能是「整页都是正文」（如列表页），置信度越低。
  const lead = score <= 0 ? 0 : Math.min(1, (score - runnerUp) / Math.max(score, 1) + 0.4);
  return Math.round(volume * lead * 100) / 100;
}

/** 节点自身的直接文本长度（不含子节点）。 */
function directText(node: HtmlNode): number {
  let length = 0;
  for (const child of node.children) {
    if (child.tag === '#text') length += (child.text ?? '').length;
  }
  return length;
}

/** 节点的全部文本。 */
export function textOf(node: HtmlNode): string {
  if (node.tag === '#text') return node.text ?? '';
  if (DROP_TAGS.has(node.tag)) return '';
  const children: HtmlNode[] = node.children;
  return children.map((child) => textOf(child)).join('');
}

/** 节点内所有链接的文字长度（算链接密度用）。 */
function linkTextLength(node: HtmlNode): number {
  if (node.tag === 'a') return textOf(node).length;
  if (node.tag === '#text') return 0;
  const children: HtmlNode[] = node.children;
  return children.reduce((sum: number, child) => sum + linkTextLength(child), 0);
}

/** 找标题：`<h1>` 优先，其次 `<title>`（去掉站点名后缀）。 */
function findTitle(root: HtmlNode): string {
  const h1 = findByTag(root, 'h1');
  if (h1) {
    const text = textOf(h1).trim();
    if (text !== '') return text;
  }

  const title = findByTag(root, 'title');
  if (!title) return '';
  // 站点名常在标题末尾（`文章标题 - 站点名` / `文章标题 | 站点名`）。
  return textOf(title)
    .trim()
    .replace(/\s*[-|–—_]\s*[^-|–—_]{1,30}$/, '')
    .trim();
}

/** 深度优先找第一个指定标签。 */
function findByTag(node: HtmlNode, tag: string): HtmlNode | null {
  if (node.tag === tag) return node;
  for (const child of node.children) {
    const found = findByTag(child, tag);
    if (found) return found;
  }
  return null;
}

/** 把节点重新序列化成 HTML（保留需要的标签与属性）。 */
export function serialize(node: HtmlNode): string {
  if (node.tag === '#text') return escape(node.text ?? '');
  if (DROP_TAGS.has(node.tag)) return '';

  /**
   * 保留的属性。
   *
   * **必须保留懒加载属性**：公众号的 `src` 是占位图，真实地址在 `data-src`。
   * 只保留 `src` 会让 `serialize` 之后的 HTML 丢掉图片（单测抓到）。
   */
  const keep = [
    'href',
    'src',
    'alt',
    'title',
    'data-src',
    'data-original',
    'data-actualsrc',
    'data-lazy-src',
    'data-url',
  ];
  const attrs = keep
    .filter((key) => (node.attrs[key] ?? '') !== '')
    .map((key) => ` ${key}="${escape(node.attrs[key] ?? '')}"`)
    .join('');

  const children: HtmlNode[] = node.children;
  const inner = children.map((child) => serialize(child)).join('');
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
}

/** 最小转义（只需处理会破坏结构的字符）。 */
function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
