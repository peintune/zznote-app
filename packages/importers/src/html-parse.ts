/**
 * HTML tokenizer（IMP-02）。
 *
 * 手写而不是用 `DOMParser`：`importers` 要能在 Node 侧跑（导入在主进程做），
 * 而 DOMParser 只在浏览器有。
 *
 * 两遍里的第一遍：**字符串 → 树**。不直接正则替换 Markdown 的原因：
 * 嵌套（`<ul><li><p>`）、属性里的 `>`、注释，这三类正则一碰就错。
 */

/** 一棵极简 DOM 树。 */
export interface HtmlNode {
  /** 标签名（小写）；`#text` 表示文本节点。 */
  tag: string;
  /** 属性（只保留需要的）。 */
  attrs: Record<string, string>;
  children: HtmlNode[];
  /** 文本节点的内容（已反转义）。 */
  text?: string;
}

/** 不需要闭合的标签。 */
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** 整块丢弃的标签（内容也不要）。 */
const DROP_TAGS = new Set(['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg']);

/**
 * 把 HTML 解析成树。
 *
 * 手写 tokenizer 而不是 `DOMParser`：`importers` 要能在 Node 侧跑（导入在 worker 里做），
 * 而 DOMParser 只在浏览器有。
 */
export function parseHtml(html: string, limits?: { depth: number; tagLength: number }): HtmlNode {
  const root: HtmlNode = { tag: '#root', attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];

  let cursor = 0;
  const length = html.length;

  while (cursor < length) {
    const nextTag = html.indexOf('<', cursor);

    // 处理标签之间的文本。
    if (nextTag < 0) {
      appendText(stack[stack.length - 1]!, html.slice(cursor));
      break;
    }
    if (nextTag > cursor) {
      appendText(stack[stack.length - 1]!, html.slice(cursor, nextTag));
    }

    // 注释：整段丢掉。
    if (html.startsWith('<!--', nextTag)) {
      const end = html.indexOf('-->', nextTag + 4);
      cursor = end < 0 ? length : end + 3;
      continue;
    }

    // doctype 与处理指令：丢掉。
    if (html.startsWith('<!', nextTag) || html.startsWith('<?', nextTag)) {
      const end = html.indexOf('>', nextTag);
      cursor = end < 0 ? length : end + 1;
      continue;
    }

    const close = findTagEnd(html, nextTag, limits?.tagLength);
    if (close < 0) {
      if (limits) throw new Error('网页标签过长或不完整。');
      // 没闭合的 `<`：当文本处理，避免死循环。
      appendText(stack[stack.length - 1]!, '<');
      cursor = nextTag + 1;
      continue;
    }

    const raw = html.slice(nextTag + 1, close);
    cursor = close + 1;

    // 闭合标签。
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim().toLowerCase();
      // 找到最近的同名节点出栈；找不到就忽略（容错），但不动 root。
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index]!.tag === name) {
          stack.length = index;
          break;
        }
      }
      continue;
    }

    const { name, attrs, selfClosing } = parseTag(raw);
    if (!name) continue;

    if (DROP_TAGS.has(name)) {
      // 跳到对应闭合标签之后。
      const endIndex = findClosingTag(html, name, cursor);
      cursor = endIndex < 0 ? length : endIndex;
      continue;
    }

    const node: HtmlNode = { tag: name, attrs, children: [] };
    stack[stack.length - 1]!.children.push(node);

    if (!selfClosing && !VOID_TAGS.has(name)) {
      if (limits && stack.length >= limits.depth) throw new Error('网页标签嵌套过深。');
      stack.push(node);
    }
  }

  return root;
}

/** 找到 `>`，跳过属性值里的引号包裹。 */
function findTagEnd(html: string, start: number, maxLength = Infinity): number {
  let quote: string | null = null;
  const end = Math.min(html.length, start + maxLength);
  for (let index = start + 1; index < end; index += 1) {
    const char = html[index]!;
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return index;
  }
  return -1;
}

/** 解析 `div class="x" id='y'` 这种标签体。 */
function parseTag(raw: string): {
  name: string;
  attrs: Record<string, string>;
  selfClosing: boolean;
} {
  const selfClosing = raw.endsWith('/');
  const body = selfClosing ? raw.slice(0, -1) : raw;
  const nameMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(body);
  if (!nameMatch) return { name: '', attrs: {}, selfClosing };

  const name = nameMatch[1]!.toLowerCase();
  const attrs: Record<string, string> = {};
  const rest = body.slice(nameMatch[0].length);

  // 带值属性：`key="v"` / `key='v'` / `key=v`。
  const withValue = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (const match of rest.matchAll(withValue)) {
    const key = match[1]!.toLowerCase();
    attrs[key] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }

  // 无值属性：`checked`、`disabled`、`selected`。值记为空串——
  // 判断是否存在必须用 `in`，因为 `''` 是 falsy（任务列表靠这个）。
  const bare = /(?:^|\s)([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?=\s|$)/g;
  for (const match of rest.replace(withValue, ' ').matchAll(bare)) {
    const key = match[1]!.toLowerCase();
    if (!(key in attrs)) attrs[key] = '';
  }

  return { name, attrs, selfClosing };
}

/** 找到 `</name>` 之后的偏移。 */
function findClosingTag(html: string, name: string, from: number): number {
  const pattern = new RegExp(`</${name}\\s*>`, 'i');
  const match = pattern.exec(html.slice(from));
  return match ? from + match.index + match[0].length : -1;
}

/** 追加文本节点，连续文本合并。 */
function appendText(parent: HtmlNode, raw: string): void {
  if (raw === '') return;
  const text = decodeEntities(raw);
  const last = parent.children[parent.children.length - 1];
  if (last && last.tag === '#text') {
    last.text = (last.text ?? '') + text;
    return;
  }
  parent.children.push({ tag: '#text', attrs: {}, children: [], text });
}

/** 反转义 HTML 实体。 */
export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_whole, hex: string) => safeChar(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_whole, dec: string) => safeChar(Number(dec)))
    .replace(/&amp;/g, '&');
}

function safeChar(code: number): string {
  // 越界码点会让 String.fromCodePoint 抛错，宁可保留原样。
  return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}
