import type { ParsedLink, ParsedTag } from './types';

/** 把代码块与行内代码替换成等长空白，保证后续匹配的 offset 仍能切回原文。 */
function maskCode(text: string): string {
  const masked = text.split('');
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to; i += 1) {
      if (masked[i] !== '\n' && masked[i] !== '\r') masked[i] = ' ';
    }
  };

  let fence: string | null = null;
  let lineStart = 0;
  for (const line of text.split(/(?<=\n)/)) {
    const trimmed = line.trimStart();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? '';
      if (fence === null) {
        fence = marker[0] ?? null;
        blank(lineStart, lineStart + line.length);
      } else if (marker[0] === fence) {
        blank(lineStart, lineStart + line.length);
        fence = null;
      } else if (fence !== null) {
        blank(lineStart, lineStart + line.length);
      }
    } else if (fence !== null) {
      blank(lineStart, lineStart + line.length);
    } else {
      // 行内代码：同一行里成对的反引号。
      const inline = /(`+)([^`\n]*?)\1/g;
      let match: RegExpExecArray | null;
      while ((match = inline.exec(line)) !== null) {
        blank(lineStart + match.index, lineStart + match.index + match[0].length);
      }
    }
    lineStart += line.length;
  }
  return masked.join('');
}

// \x5B / \x5D 即 [ / ]：字符类里用十六进制转义，避免多余反斜杠。
const WIKI_LINK = /(!?)\[\[([^\x5B\x5D|#]+?)(?:#([^\x5B\x5D|]+?))?(?:\|([^\x5B\x5D]+?))?\]\]/g;
// 用 lookbehind 保持前导字符不被消费，连续的两个标签才能都匹配到。
const INLINE_TAG = /(?<=^|[\s([{，。！？、；：""''（【])#([\p{L}\p{N}_/-]+)/gmu;
const HEX_COLOR = /^[0-9a-fA-F]{3,8}$/;

/**
 * 解析 Obsidian 方言的双链与嵌入：[[笔记]]、[[笔记#标题]]、[[笔记|显示]]、![[图片.png|300]]。
 * 代码块和行内代码里的字面量不当作链接。
 */
export function parseLinks(text: string): ParsedLink[] {
  const masked = maskCode(text);
  const links: ParsedLink[] = [];
  for (const match of masked.matchAll(WIKI_LINK)) {
    const start = match.index ?? 0;
    const target = (match[2] ?? '').trim();
    if (target.length === 0) continue;
    links.push({
      raw: text.slice(start, start + match[0].length),
      target,
      heading: match[3]?.trim() ?? null,
      display: match[4]?.trim() ?? null,
      embed: match[1] === '!',
      start,
      end: start + match[0].length,
    });
  }
  return links;
}

/**
 * 一个字符串能不能当标签用。
 *
 * 至少要有一个字母或数字：`#/`（路由根）、`#-`、`#_` 这类纯符号不是标签。
 * 实测过：一个 12GB 的代码库里 `/` 是出现最多的「标签」（1.4 万次）。
 */
const HAS_WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * 解析正文标签（#标签、#父/子）和 frontmatter 的 tags。
 *
 * 排除：标题 # 后跟空格、URL 锚点、行内代码与围栏代码、纯十六进制色值、纯数字、
 * 纯符号，以及 **Markdown 链接目标**。
 *
 * 最后一条的来由：`INLINE_TAG` 把 `(` 当作合法的前导字符（Obsidian 允许 `(#标签)`），
 * 但紧跟在 `]` 后面的 `(` 是链接目标，`[安全](#security)` 里的 `#security`
 * 是页内跳转锚点，不是标签。目录式的 README 里这种写法一篇就有几十个。
 */
export function parseTags(text: string, frontmatterTags: string[] = []): ParsedTag[] {
  const masked = maskCode(text);
  const tags: ParsedTag[] = [];
  for (const match of masked.matchAll(INLINE_TAG)) {
    const tag = match[1] ?? '';
    const index = match.index ?? 0;
    const start = index + match[0].indexOf('#');
    if (!tag || HEX_COLOR.test(tag) || /^\d+$/.test(tag)) continue;
    if (!HAS_WORD_CHAR.test(tag)) continue;
    // `](#锚点)`：`#` 前面是 `(`，`(` 前面是 `]`。
    if (masked[start - 1] === '(' && masked[start - 2] === ']') continue;
    tags.push({
      raw: `#${tag}`,
      tag,
      start,
      end: start + tag.length + 1,
      source: 'body',
    });
  }
  for (const tag of frontmatterTags) {
    tags.push({ raw: tag, tag, start: -1, end: -1, source: 'frontmatter' });
  }
  return tags;
}
