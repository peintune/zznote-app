/**
 * 反链与「提到了但没链接」的匹配逻辑（ED-05）。
 *
 * 两类反链的数据来源不同：
 * - **已链接**：索引表 `links` 里有记录（`[[双链]]` / `![[嵌入]]` / `[相对](x.md)`），
 *   结构化、便宜；
 * - **提到了但没链接**：正文里出现了目标笔记的标题或别名，但没写成链接。
 *
 * 第二类不能靠 `links` 表（那里只有结构化的链接目标），也不适合在查询时全库读文件
 * （1 万篇要几秒）。这里走 `chunks` 表：块文本与起始行号都在索引里，
 * `LIKE` 一次就定位到「哪个文件的哪一块提到了它」，再由本模块算出精确行号。
 *
 * 本文件全是纯函数：不碰 SQL、不碰文件系统，`what counts as a mention`
 * 这类判断可以直接单测，不必造笔记库。
 */

/** 一块被 `LIKE` 命中的正文（对应 `chunks` 表的一行）。 */
export interface ChunkCandidate {
  path: string;
  /** 块文本。 */
  text: string;
  /** 该块在文件里的起始行号（从 1 开始，与 `chunks.start_line` 一致）。 */
  startLine: number;
}

/** 一处反链。 */
export interface BacklinkHit {
  /** 指向当前笔记的那篇笔记。 */
  path: string;
  /** 命中的标题/别名。 */
  phrase: string;
  /** 行号（从 1 开始）。 */
  line: number;
  /** 该行原文（截断到 200 字，界面直接展示）。 */
  text: string;
  /**
   * `link` = 这处已经是 `[[链接]]` 或指向本文的 Markdown 链接；
   * `text` = 只是纯文本（手册 04：面板分「已链接」与「提到了但没链接」两块）。
   */
  kind: 'link' | 'text';
}

/** 匹配选项。 */
export interface MentionOptions {
  /**
   * 短语少于这个字符数就不参与匹配。
   *
   * 默认 2：单字标题（`我`、`日`）在正文里几乎必然出现，报出来全是噪音。
   */
  minPhraseLength?: number;
  /** 每篇笔记最多保留多少处，避免长文档把面板刷爆。 */
  maxPerSource?: number;
}

/**
 * 把代码块与行内代码替换成等长空白。
 *
 * 复用 CORE-01 `parseLinks` 的思路：反链匹配必须**跳过代码**，
 * 否则一篇讲 Markdown 语法的笔记会把所有标题都「提到」一遍。
 * 替换成等长空白而不是删除，是为了让偏移量与原文一致。
 */
export function maskCode(text: string): string {
  const chars = text.split('');
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to; i += 1) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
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
      } else {
        blank(lineStart, lineStart + line.length);
        if (marker[0] === fence) fence = null;
      }
    } else if (fence !== null) {
      blank(lineStart, lineStart + line.length);
    } else {
      const inline = /(`+)([^`\n]*?)\1/g;
      let match: RegExpExecArray | null;
      while ((match = inline.exec(line)) !== null) {
        blank(lineStart + match.index, lineStart + match.index + match[0].length);
      }
    }
    lineStart += line.length;
  }
  return chars.join('');
}

/** 一段 `[[...]]` 链接在正文里的位置与目标。 */
export interface LinkSpan {
  start: number;
  end: number;
  target: string;
}

/** 找出一段文本里所有 wiki 链接的位置与目标。 */
export function linkSpans(text: string): LinkSpan[] {
  const spans: LinkSpan[] = [];
  const pattern = /!?\[\[([^\x5B\x5D|#]+?)(?:#[^\x5B\x5D|]*)?(?:\|[^\x5B\x5D]*)?\]\]/g;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    spans.push({ start, end: start + match[0].length, target: (match[1] ?? '').trim() });
  }
  return spans;
}

/**
 * 归一化链接目标为「笔记主名」。
 *
 * 写法很多：`[[笔记]]`、`[[笔记.md]]`、`[[目录/笔记]]`、`[[笔记#标题]]`。
 * 反链匹配只要主名一致就算命中——这正是 Obsidian 的行为。
 */
export function normalizeLinkTarget(target: string): string {
  const withoutHeading = target.split('#')[0] ?? target;
  const withoutExt = withoutHeading.replace(/\.(md|markdown)$/i, '');
  const base = withoutExt.split('/').pop() ?? withoutExt;
  return base.trim();
}

/** 判断一条链接目标是否指向给定笔记路径（按主名比较）。 */
export function linkTargetsPath(target: string, path: string): boolean {
  const linkName = normalizeLinkTarget(target);
  if (linkName === '') return false;
  return linkName === noteBaseName(path);
}

/** 路径 → 笔记主名（去目录、去扩展名）。 */
export function noteBaseName(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(/\.(md|markdown)$/i, '');
}

/**
 * 从命中的块里算出反链条目。
 *
 * `phrases` 是当前笔记的标题与别名。同一个位置只报最长的那一个
 * （`产品需求文档` 命中时不要再报一次 `产品需求`）——否则面板里全是重复项。
 */
export function mentionsFromChunks(
  chunks: readonly ChunkCandidate[],
  phrases: readonly string[],
  selfPath: string,
  options: MentionOptions = {},
): BacklinkHit[] {
  const minLength = options.minPhraseLength ?? 2;
  const maxPerSource = options.maxPerSource ?? 20;

  const needles = [
    ...new Set(
      phrases.map((value) => value.trim()).filter((value) => Array.from(value).length >= minLength),
    ),
  ].sort((a, b) => b.length - a.length);
  if (needles.length === 0) return [];

  const out: BacklinkHit[] = [];
  const perSource = new Map<string, number>();

  for (const chunk of chunks) {
    // 提到自己不算反链。
    if (chunk.path === selfPath) continue;
    const used = perSource.get(chunk.path) ?? 0;
    if (used >= maxPerSource) continue;

    const masked = maskCode(chunk.text);
    const spans = linkSpans(chunk.text);
    const lines = chunk.text.split(/\r?\n/);
    const claimed: { start: number; end: number }[] = [];
    let emitted = used;

    for (const needle of needles) {
      let index = masked.indexOf(needle);
      while (index >= 0 && emitted < maxPerSource) {
        const end = index + needle.length;
        // 已被更长的短语占用同一段文字，跳过。
        if (claimed.some((span) => index < span.end && end > span.start)) {
          index = masked.indexOf(needle, end);
          continue;
        }

        const offsetInChunk = masked.slice(0, index).split('\n').length - 1;
        const line = chunk.startLine + offsetInChunk;
        const text = (lines[offsetInChunk] ?? '').trim().slice(0, 200);
        const span = spans.find((item) => index >= item.start && index < item.end);
        // 判断「这处是不是已经链接到本文」有两种依据：
        // ① 链接目标的主名等于本文主名（`[[本笔记]]` / `[[目录/本笔记]]`）；
        // ② 链接目标的主名等于命中的短语（`[[标题或别名]]`，标题来自 frontmatter，
        //    与文件名不同时 ① 会漏判）。
        const linked = span
          ? linkTargetsPath(span.target, selfPath) ||
            normalizeLinkTarget(span.target) === normalizeLinkTarget(needle)
          : false;

        out.push({
          path: chunk.path,
          phrase: needle,
          line,
          text,
          // 同一段文字在 `[[本笔记]]` 里就是「已链接」，否则是纯文本提及。
          kind: linked ? 'link' : 'text',
        });
        claimed.push({ start: index, end });
        emitted += 1;
        index = masked.indexOf(needle, end);
      }
    }

    perSource.set(chunk.path, emitted);
  }

  return dedupe(out);
}

/** 同行同短语只留一条；`link` 优先于 `text`。 */
function dedupe(hits: readonly BacklinkHit[]): BacklinkHit[] {
  const merged = new Map<string, BacklinkHit>();
  for (const hit of hits) {
    const key = `${hit.path}\u0000${hit.line}\u0000${hit.phrase}`;
    const existing = merged.get(key);
    if (!existing || (existing.kind === 'text' && hit.kind === 'link')) merged.set(key, hit);
  }
  return [...merged.values()].sort((a, b) =>
    a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path),
  );
}
