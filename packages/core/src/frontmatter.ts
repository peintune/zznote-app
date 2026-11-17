import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';
import { isMap, isScalar, parse, parseDocument } from 'yaml';

import type { FrontmatterFields, ParsedFrontmatter } from './types';

const OPENING = /^(\uFEFF?)(---[ \t]*\r?\n)/;
const CLOSING = /(?:^|\r?\n)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

interface Split {
  prefix: string;
  openingLine: string;
  closingLine: string;
  yamlText: string;
  body: string;
  newline: '\n' | '\r\n';
}

function split(text: string): Split | null {
  const opening = OPENING.exec(text);
  if (!opening) return null;
  const rest = text.slice(opening[0].length);
  const closing = CLOSING.exec(rest);
  if (!closing) return null;
  return {
    prefix: opening[1] ?? '',
    openingLine: opening[2] ?? '---\n',
    closingLine: closing[0],
    yamlText: rest.slice(0, closing.index),
    body: rest.slice(closing.index + closing[0].length),
    newline: text.includes('\r\n') ? '\r\n' : '\n',
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? (value as string[])
    : undefined;
}

function parseData(yamlText: string): Record<string, unknown> {
  try {
    const value: unknown = parse(yamlText);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function knownFields(data: Record<string, unknown>): FrontmatterFields {
  return {
    id: asString(data.id),
    title: asString(data.title),
    tags: asStringArray(data.tags),
    aliases: asStringArray(data.aliases),
    created: asString(data.created),
    updated: asString(data.updated),
    source: asString(data.source),
    summary: asString(data.summary),
  };
}

/** 读取 frontmatter。解析失败时 data 为空，但正文逐字节保留。 */
export function parseFrontmatter(text: string): ParsedFrontmatter {
  const parts = split(text);
  if (!parts) {
    return {
      present: false,
      yamlText: '',
      body: text,
      newline: text.includes('\r\n') ? '\r\n' : '\n',
      data: {},
      known: {},
    };
  }
  const data = parseData(parts.yamlText);
  return {
    present: true,
    yamlText: parts.yamlText,
    body: parts.body,
    newline: parts.newline,
    data,
    known: knownFields(data),
  };
}

interface Replacement {
  start: number;
  end: number;
  text: string;
}

/**
 * 只改写约定字段的值区域，未识别字段、注释、块结构和正文逐字节保留。
 * JSON 是 YAML 1.2 的合法子集，用 JSON.stringify 生成单行值可避免缩进/换行污染。
 * 没有 frontmatter 时才新建；调用方必须确保这是用户明确触发的写入（规则 10）。
 */
export function setFrontmatterFields(text: string, patch: FrontmatterFields): string {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return text;

  const parts = split(text);
  if (!parts) {
    const newline = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = entries.map(([key, value]) => `${key}: ${JSON.stringify(value)}${newline}`);
    return `---${newline}${lines.join('')}---${newline}${text}`;
  }

  const doc = parseDocument(parts.yamlText);
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, 'frontmatter is not a YAML mapping');
  }

  const replacements: Replacement[] = [];
  const additions: string[] = [];
  for (const [key, value] of entries) {
    const pair = doc.contents.items.find(
      (item) => isScalar(item.key) && String(item.key.value) === key,
    );
    const range = pair?.value?.range;
    const start = range?.[0];
    const end = range?.[1];
    if (pair && typeof start === 'number' && typeof end === 'number') {
      replacements.push({ start, end, text: JSON.stringify(value) });
    } else if (!pair) {
      additions.push(`${key}: ${JSON.stringify(value)}${parts.newline}`);
    } else {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, 'frontmatter field has no writable range');
    }
  }

  let yamlText = parts.yamlText;
  for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
    yamlText =
      yamlText.slice(0, replacement.start) + replacement.text + yamlText.slice(replacement.end);
  }
  if (additions.length > 0) {
    if (!yamlText.endsWith('\n')) yamlText += parts.newline;
    yamlText += additions.join('');
  }

  let closingLine = parts.closingLine;
  const leading = closingLine.startsWith('\r\n')
    ? '\r\n'
    : closingLine.startsWith('\n')
      ? '\n'
      : '';
  if (leading && yamlText.endsWith('\n')) closingLine = closingLine.slice(leading.length);
  return parts.prefix + parts.openingLine + yamlText + closingLine + parts.body;
}
