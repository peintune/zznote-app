/**
 * 语雀 `.lakebook` 的格式解析（IMP-06）。
 *
 * ## 格式（语雀官方开发者文档 + 实测结构）
 *
 * `.lakebook` 是 **tar 包**（可能 gzip），展开后：
 *
 * ```
 * <某个子目录>/          ← tar 内通常有一层包装目录
 *   $meta.json           ← 知识库元数据（目录树 + 文档清单）
 *   abc123def.json       ← 一篇文档，文件名 = toc 里的 url（slug）
 *   9f8e7d6c5.json       ← 另一篇
 * ```
 *
 * `$meta.json` 是**双层 JSON**：外层的 `meta` 字段值本身是一个 JSON **字符串**：
 * `{"meta": "{\"book\":{\"name\":...,\"tocYml\":\"- title: ...\\n type: TITLE...\"}}"}`
 *
 * `tocYml` 是 YAML 文本，但结构非常简单（`title` / `type` / `url` / `level`
 * / `uuid` / `parent_uuid` / `prev_uuid` / `sibling_uuid`），**不需要引 YAML 库**——
 * 逐行按 `key: value` 解析即可，缩进层级用 `level` 字段而不是 YAML 缩进。
 *
 * ## 决策
 *
 * 1. **tar 解包手写**（只读 ustar/pax 头），理由与 exporters 的 zip 相同：
 *    能力需求极小（顺序读条目、不做压缩处理），引 `tar` 库再写 ADR 论证
 *    反而更重。gzip 用 Node 内置的 `zlib.gunzipSync`。
 * 2. **body_html 走现有 HTML 管线**。语雀文档自带 `body_html` 字段（Lake 的
 *    HTML 序列化），`htmlToMarkdown` 已处理列表/表格/代码块。`body_asl`（Lake
 *    原生 JSON）的还原度更高，但卡片类型有 40+，等真实样本再决定是否值得做。
 * 3. **目录树按 uuid/parent_uuid 构造**，`type: TITLE` 的条目是纯分组标题
 *    （没有对应文档），转成目录。
 */

import { gunzipSync } from 'node:zlib';

/** toc 里的一条。 */
export interface TocEntry {
  title: string;
  /** `TITLE`（分组标题，无文档）或 `DOC`。 */
  type: string;
  /** 文档 slug（= json 文件名）。TITLE 条目为空串。 */
  url: string;
  /** 层级（0 起）。 */
  level: number;
  uuid?: string;
  parentUuid?: string;
  prevUuid?: string;
  siblingUuid?: string;
}

/** 一篇语雀文档（从 ${slug}.json 解析）。 */
export interface LakeDoc {
  title: string;
  /** HTML 正文（Lake 的 HTML 序列化）。 */
  bodyHtml: string;
  slug: string;
  wordCount: number;
  /** 是否是表格/数据表类文档（body_asl 里是表格卡片，Markdown 只能提示）。 */
  isTable: boolean;
}

/** lakebook 解析结果。 */
export interface Lakebook {
  /** 知识库名。 */
  name: string;
  /** toc（按文档顺序）。 */
  toc: TocEntry[];
  /** 文档（slug → 内容）。 */
  docs: Map<string, LakeDoc>;
  /** 非致命问题。 */
  warnings: string[];
}

/** 解析错误。 */
export class LakebookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LakebookError';
  }
}

// ── tar 解包（只读 ustar/pax，条目数据 gzip 可能在外层）──

/** tar 里的一个条目。 */
export interface TarEntry {
  path: string;
  data: Uint8Array;
}

const BLOCK = 512;

/** 判断 512 字节块是否全零（tar 的结束标记）。 */
function isZeroBlock(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i += 1) {
    if (block[i] !== 0) return false;
  }
  return true;
}

/** 八进制字段（以 NUL 或空格结尾）转数字。 */
function octal(block: Uint8Array, offset: number, length: number): number {
  let text = '';
  for (let i = 0; i < length; i += 1) {
    const char = block[offset + i]!;
    if (char === 0 || char === 0x20) break;
    text += String.fromCharCode(char);
  }
  const value = parseInt(text, 8);
  return Number.isNaN(value) ? 0 : value;
}

/** 字符串字段（NUL 结尾）。 */
function cString(block: Uint8Array, offset: number, length: number): string {
  const end = block.indexOf(0, offset);
  const stop = end === -1 || end > offset + length ? offset + length : end;
  return Buffer.from(block.subarray(offset, stop)).toString('utf8');
}

/**
 * 解 tar 包（不处理压缩）。
 *
 * 只支持 ustar/pax 的**普通文件条目**；目录条目跳过（路径由文件条目携带）。
 * 防炸弹：条目数与累计字节数有上限（调用方再过 `LIMITS`）。
 */
export function untar(
  buffer: Uint8Array,
  limits?: { maxEntries: number; maxBytes: number },
): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let totalBytes = 0;
  const maxEntries = limits?.maxEntries ?? 100_000;
  const maxBytes = limits?.maxBytes ?? 5 * 1024 * 1024 * 1024;

  while (offset + BLOCK <= buffer.length) {
    const header = buffer.subarray(offset, offset + BLOCK);
    if (isZeroBlock(header)) break;
    if (entries.length >= maxEntries || totalBytes >= maxBytes) {
      throw new LakebookError('tar 条目数或总大小超限（可能是炸弹文件）');
    }

    const name = cString(header, 0, 100);
    const size = octal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] ?? 0);
    // ustar 的 prefix（长路径）。
    const prefix = cString(header, 345, 155);
    const fullName = prefix !== '' ? `${prefix}/${name}` : name;

    offset += BLOCK;
    const data = buffer.subarray(offset, offset + size);
    offset += Math.ceil(size / BLOCK) * BLOCK;

    // 只收普通文件（'0' 或 NUL）；目录（'5'）等其它类型跳过。
    if (typeFlag === '0' || typeFlag === '\u0000') {
      totalBytes += size;
      entries.push({ path: fullName, data });
    }
  }
  return entries;
}

/** 读 `.lakebook`（tar 或 tar.gz）并解出条目。 */
export function readLakebookArchive(file: Uint8Array): TarEntry[] {
  // gzip 魔数 1f 8b。
  const isGzip = file[0] === 0x1f && file[1] === 0x8b;
  const tar = isGzip ? gunzipSync(Buffer.from(file)) : Buffer.from(file);
  return untar(new Uint8Array(tar));
}

// ── $meta.json 与 tocYml ──

/** 行级解析 tocYml（结构是 `- key: value` 的扁平列表，不需要真 YAML）。 */
export function parseTocYml(text: string): TocEntry[] {
  const entries: TocEntry[] = [];
  let current: Partial<TocEntry> | null = null;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line.trim() === '') continue;
    // 新条目以 `- ` 开头（可能有缩进）。
    const itemMatch = /^\s*-\s*(.*)$/.exec(line);
    if (itemMatch) {
      if (current && current.title !== undefined) entries.push(current as TocEntry);
      current = {};
      const rest = itemMatch[1] ?? '';
      applyField(current, rest);
      continue;
    }
    if (current) applyField(current, line.trim());
  }
  if (current && current.title !== undefined) entries.push(current as TocEntry);
  return entries;
}

/** 把 `key: value` 写进条目。 */
function applyField(entry: Partial<TocEntry>, text: string): void {
  const match = /^([a-zA-Z_]+):\s*(.*)$/.exec(text);
  if (!match) return;
  const [, key, rawValue] = match;
  let value = (rawValue ?? '').trim();
  // 值可能带引号。
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1);
  }
  switch (key) {
    case 'title':
      entry.title = value;
      break;
    case 'type':
      entry.type = value;
      break;
    case 'url':
      entry.url = value;
      break;
    case 'level':
      entry.level = Number.parseInt(value, 10) || 0;
      break;
    case 'uuid':
      entry.uuid = value;
      break;
    case 'parent_uuid':
      entry.parentUuid = value;
      break;
    case 'prev_uuid':
      entry.prevUuid = value;
      break;
    case 'sibling_uuid':
      entry.siblingUuid = value;
      break;
    default:
      break;
  }
}

/** 解析 $meta.json（双层 JSON：meta 字段是字符串再解一次）。 */
export function parseMetaJson(text: string): { name: string; toc: TocEntry[] } {
  let outer: { meta?: unknown };
  try {
    outer = JSON.parse(text) as { meta?: unknown };
  } catch {
    throw new LakebookError('$meta.json 不是合法 JSON');
  }
  if (typeof outer.meta !== 'string') {
    throw new LakebookError('$meta.json 的 meta 字段不是字符串（lakebook 双层结构）');
  }
  let inner: { book?: { name?: unknown; tocYml?: unknown } };
  try {
    inner = JSON.parse(outer.meta) as { book?: { name?: unknown; tocYml?: unknown } };
  } catch {
    throw new LakebookError('$meta.json 的 meta 值不是合法 JSON');
  }
  const name = typeof inner.book?.name === 'string' ? inner.book.name : '';
  const tocYml = typeof inner.book?.tocYml === 'string' ? inner.book.tocYml : '';
  return { name, toc: parseTocYml(tocYml) };
}

/** 解析一篇 ${slug}.json。 */
export function parseLakeDoc(text: string, slug: string): LakeDoc {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new LakebookError(`文档 ${slug}.json 不是合法 JSON`);
  }
  const str = (key: string): string =>
    typeof parsed[key] === 'string' ? (parsed[key] as string) : '';
  const bodyAsl = str('body_asl');
  return {
    title: str('title') || slug,
    // body 与 body_html 都可能存在，html 优先（结构信息更全）。
    bodyHtml: str('body_html') || str('body'),
    slug,
    wordCount: typeof parsed.word_count === 'number' ? parsed.word_count : 0,
    // 表格类卡片在 asl 里的标志是 ne-table / laketable。
    isTable: /ne-table|laketable/i.test(bodyAsl),
  };
}

/**
 * 从 tar 条目组装 Lakebook。
 *
 * tar 里通常有一层包装目录（repo_dir），所有路径先剥掉公共前缀。
 */
export function assembleLakebook(entries: TarEntry[]): Lakebook {
  const warnings: string[] = [];
  const prefix = commonPrefix(entries.map((entry) => entry.path));

  const metaEntry = entries.find((entry) => strip(entry.path, prefix) === '$meta.json');
  if (!metaEntry) throw new LakebookError('没有找到 $meta.json（不是 lakebook 格式？）');

  const { name, toc } = parseMetaJson(Buffer.from(metaEntry.data).toString('utf8'));

  const docs = new Map<string, LakeDoc>();
  for (const entry of entries) {
    const rel = strip(entry.path, prefix);
    if (rel === '$meta.json' || !rel.endsWith('.json')) continue;
    const slug = rel.replace(/\.json$/, '');
    try {
      docs.set(slug, parseLakeDoc(Buffer.from(entry.data).toString('utf8'), slug));
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
  }

  // toc 里有 url 但找不到文档的，标警告（可能导出不完整）。
  for (const item of toc) {
    if (item.type === 'DOC' && item.url !== '' && !docs.has(item.url)) {
      warnings.push(`目录里的「${item.title}」没有对应的文档（${item.url}.json 缺失）`);
    }
  }

  return { name: name !== '' ? name : '语雀知识库', toc, docs, warnings };
}

/** 公共目录前缀（tar 的包装目录）。 */
function commonPrefix(paths: string[]): string {
  if (paths.length === 0) return '';
  const first = paths[0]!.split('/');
  let common = first.slice(0, -1); // 最后一段是文件名，不参与。
  for (const path of paths.slice(1)) {
    const segments = path.split('/');
    let index = 0;
    while (
      index < common.length &&
      index < segments.length - 1 &&
      common[index] === segments[index]
    ) {
      index += 1;
    }
    common = common.slice(0, index);
    if (common.length === 0) break;
  }
  return common.length === 0 ? '' : `${common.join('/')}/`;
}

/** 去前缀。 */
function strip(path: string, prefix: string): string {
  return prefix !== '' && path.startsWith(prefix) ? path.slice(prefix.length) : path;
}
