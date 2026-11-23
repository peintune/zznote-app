import { parseFrontmatter } from '@zznote/core';
import { stripNoteBoilerplate } from '@zznote/shared';

/**
 * 建索引用的 Markdown 切块（手册 08「切块」）。
 * 这是「转纯文本供检索」，不是 ED-01 的 Markdown 往返保真序列化：
 * 不修改任何用户文件，只把语法标记降噪后写进 chunks.text。
 */
export interface NoteChunk {
  ord: number;
  headingPath: string;
  text: string;
  startLine: number;
  endLine: number;
  /** 代码块保留在块里但单独标记，deep 扩展词不从代码里取（手册 08）。 */
  hasCode: boolean;
}

export interface ChunkOptions {
  /** 目标块长，默认 200–800 字。 */
  minChars?: number;
  maxChars?: number;
}

interface Unit {
  text: string;
  startLine: number;
  endLine: number;
  headingPath: string;
  hasCode: boolean;
  forceBreak: boolean;
}

interface Heading {
  level: number;
  text: string;
}

function headingPath(stack: Heading[]): string {
  return stack.map((heading) => heading.text).join(' > ');
}

/** 语法标记降噪；代码块内部原样保留（术语、API 名往往在代码里）。 */
function cleanLine(line: string, inCode: boolean): string {
  if (inCode) return line;
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^\s{0,3}>\s?/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^\s*\|?[\s:|-]+\|\s*$/, '')
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentences(text: string): string[] {
  const parts = text.match(/[^。！？；!?;]+[。！？；!?;]*/gu);
  return parts && parts.length > 0 ? parts : [text];
}

function lastSentence(text: string): string {
  const sentences = splitSentences(text);
  return sentences[sentences.length - 1] ?? '';
}

/** 按码点切，避免把代理对切成两半。 */
function hardSplit(text: string, max: number): string[] {
  const chars = Array.from(text);
  const pieces: string[] = [];
  for (let i = 0; i < chars.length; i += max) pieces.push(chars.slice(i, i + max).join(''));
  return pieces;
}

/** 超长段落按句子边界切，单句仍超长才硬切。 */
function splitLong(text: string, max: number): string[] {
  const pieces: string[] = [];
  let buffer = '';
  for (const sentence of splitSentences(text)) {
    if (sentence.length > max) {
      if (buffer) pieces.push(buffer);
      buffer = '';
      pieces.push(...hardSplit(sentence, max));
      continue;
    }
    if (buffer && (buffer + sentence).length > max) {
      pieces.push(buffer);
      buffer = '';
    }
    buffer += sentence;
    if (buffer.length >= max) {
      pieces.push(buffer);
      buffer = '';
    }
    // 句子本身不会超过 max（上面已先收口），因此 pieces 恒 <= max。
  }
  if (buffer.trim()) pieces.push(buffer);
  return pieces.length > 0 ? pieces : [text.slice(0, max)];
}

function makeChunk(ord: number, units: Unit[]): NoteChunk {
  const first = units[0];
  const last = units[units.length - 1];
  return {
    ord,
    headingPath: units.find((unit) => unit.headingPath)?.headingPath ?? '',
    text: units
      .map((unit) => unit.text)
      .join('\n')
      .trim(),
    startLine: first?.startLine ?? 1,
    endLine: last?.endLine ?? first?.startLine ?? 1,
    hasCode: units.some((unit) => unit.hasCode),
  };
}

function packUnits(units: Unit[], min: number, max: number): NoteChunk[] {
  const chunks: NoteChunk[] = [];
  let buffer: Unit[] = [];
  let length = 0;

  const flush = (): void => {
    if (buffer.length === 0) return;
    chunks.push(makeChunk(chunks.length, buffer));
    buffer = [];
    length = 0;
  };

  for (const unit of units) {
    // 标题切换必须收口：否则短章节会并进上一章节的块，heading_path 就错了。
    // 代价是短笔记会产生一些小于 min 的块，检索侧可接受（手册 08 是目标值不是硬约束）。
    if (unit.forceBreak) flush();
    if (unit.text.length > max) {
      flush();
      let overlap = '';
      for (const [index, piece] of splitLong(unit.text, max).entries()) {
        // 相邻块重叠 1 句；重叠会让块略超 max，这是设计取舍（保证检索上下文连续）。
        // 没有句末标点的硬切片段不重叠，避免把半个词复制一遍。
        const prefix = index > 0 ? overlap : '';
        chunks.push(makeChunk(chunks.length, [{ ...unit, text: (prefix + piece).trim() }]));
        const tail = lastSentence(piece);
        overlap = /[。！？；!?;]$/u.test(tail) ? tail : '';
      }
      continue;
    }
    if (buffer.length > 0 && length + unit.text.length > max) flush();
    buffer.push(unit);
    length += unit.text.length + 1;
    if (length >= min) flush();
  }
  flush();
  return chunks;
}

/** Markdown：按标题层级切块，超长段落按句子切并让相邻块重叠 1 句。 */
export function chunkMarkdown(text: string, options: ChunkOptions = {}): NoteChunk[] {
  const min = options.minChars ?? 200;
  const max = options.maxChars ?? 800;
  const frontmatter = parseFrontmatter(text);
  const prefixLength = text.length - frontmatter.body.length;
  // 前缀里有 N 个换行时，body 第一行是原文第 N+1 行。
  const baseLine = prefixLength === 0 ? 1 : text.slice(0, prefixLength).split('\n').length;
  const lines = stripNoteBoilerplate(frontmatter.body).split('\n');
  const units: Unit[] = [];
  const headings: Heading[] = [];
  let fence: string | null = null;
  let paragraph: string[] = [];
  let paraStart = baseLine;
  let paraCode = false;

  const flushParagraph = (endLine: number): void => {
    const body = paragraph.join(' ').trim();
    if (body) {
      units.push({
        text: body,
        startLine: paraStart,
        endLine: Math.max(paraStart, endLine),
        headingPath: headingPath(headings),
        hasCode: paraCode,
        forceBreak: false,
      });
    }
    paragraph = [];
    paraCode = false;
  };

  lines.forEach((rawLine, index) => {
    const lineNo = baseLine + index;
    const line = rawLine.replace(/\r$/, '');
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]?.[0] ?? '`';
      if (fence === null) {
        flushParagraph(lineNo - 1);
        fence = marker;
        paraStart = lineNo;
        paraCode = true;
      } else if (marker === fence) {
        flushParagraph(lineNo - 1);
        fence = null;
      } else {
        paragraph.push(line);
        paraCode = true;
      }
      return;
    }
    if (fence !== null) {
      if (paragraph.length === 0) paraStart = lineNo;
      paragraph.push(line);
      paraCode = true;
      return;
    }

    const headingMatch = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      flushParagraph(lineNo - 1);
      const level = headingMatch[1]?.length ?? 1;
      const text = cleanLine(headingMatch[2] ?? '', false);
      while (headings.length > 0 && (headings[headings.length - 1]?.level ?? 0) >= level) {
        headings.pop();
      }
      if (text) headings.push({ level, text });
      units.push({
        text,
        startLine: lineNo,
        endLine: lineNo,
        headingPath: headingPath(headings),
        hasCode: false,
        forceBreak: true,
      });
      return;
    }
    if (line.trim() === '') {
      flushParagraph(lineNo - 1);
      return;
    }
    const cleaned = cleanLine(line, false);
    if (!cleaned) return;
    if (paragraph.length === 0) paraStart = lineNo;
    paragraph.push(cleaned);
  });
  flushParagraph(baseLine + lines.length - 1);
  return packUnits(units, min, max);
}

/** 非 Markdown 的纯文本 / 代码 / HTML：按空行分段，共用同一套打包与重叠逻辑。 */
export function chunkPlainText(text: string, options: ChunkOptions = {}): NoteChunk[] {
  const min = options.minChars ?? 200;
  const max = options.maxChars ?? 800;
  const stripped = text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ');
  const units: Unit[] = [];
  let paragraph: string[] = [];
  let startLine = 1;
  const flush = (endLine: number): void => {
    const body = paragraph.join(' ').replace(/\s+/g, ' ').trim();
    if (body) {
      units.push({
        text: body,
        startLine,
        endLine: Math.max(startLine, endLine),
        headingPath: '',
        hasCode: false,
        forceBreak: false,
      });
    }
    paragraph = [];
  };
  stripped.split('\n').forEach((line, index) => {
    const lineNo = index + 1;
    if (line.trim() === '') {
      flush(lineNo - 1);
      startLine = lineNo + 1;
      return;
    }
    if (paragraph.length === 0) startLine = lineNo;
    paragraph.push(line.replace(/\r$/, ''));
  });
  flush(stripped.split('\n').length);
  return packUnits(units, min, max);
}
