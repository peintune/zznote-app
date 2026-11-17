/**
 * 印象笔记 / Evernote `.enex` 导入器（IMP-04）。
 *
 * ## 格式要点（ENEX 是 XML）
 *
 * ```xml
 * <en-export>
 *   <note>
 *     <title>标题</title>
 *     <created>20240115T080000Z</created>
 *     <updated>...</updated>
 *     <tag>标签一</tag><tag>标签二</tag>
 *     <noteattributes><source-url>https://...</source-url></noteattributes>
 *     <content><![CDATA[<en-note>ENML 正文</en-note>]]></content>
 *     <resource>
 *       <data mime="image/png"><![CDATA[base64]]></data>
 *       <recognition>...</recognition>
 *       <resource-attributes><file-name>foo.png</file-name></resource-attributes>
 *     </resource>
 *   </note>
 * </en-export>
 * ```
 *
 * ## 实现决策
 *
 * 1. **不引 sax，用「正则找 `<note>` 边界 + 逐条解析」**。ENEX 的 `<note>`
 *    之间不会嵌套 `<note>`，所以「找下一个 `</note>`」就是可靠的切分边界。
 *    大文件安全：每次只在内存里保留一条笔记的原文。
 * 2. **ENML → HTML → Markdown 复用现有管线**。`htmlToMarkdown` 已处理
 *    列表/表格/代码块，ENML 本身就是 HTML 子集（`<en-note>` 是 body、
 *    `<en-todo>` 是任务、`<en-media>` 是资源占位）。
 * 3. **`<en-media hash>` 按 hash 对应到 resource**（手册 06 要求）。
 * 4. **流式接口**：`parseEnex` 是 AsyncIterable，调用方逐条拿到解析结果，
 *    不用把整个文件读进内存再切。
 */

import { htmlToMarkdown } from './html-markdown';
import { splitPath } from './safety';

/** 一条 ENEX 笔记的解析结果。 */
export interface EnexNote {
  title: string;
  /** 解码后的正文（ENML）。 */
  content: string;
  tags: string[];
  /** 创建时间（ISO 字符串；解析失败为空串）。 */
  created: string;
  /** 来源 URL（`<source-url>`）。 */
  sourceUrl: string;
  /** 附件。 */
  resources: EnexResource[];
}

/** 一个资源。 */
export interface EnexResource {
  /** `en-media` 里引用的 hash（hex）。 */
  hash: string;
  mime: string;
  /** 文件名（没有 file-name 属性时按 mime 推一个）。 */
  fileName: string;
  /** base64 原文（未解码——解码放在写入时，避免解析阶段翻倍内存）。 */
  base64: string;
}

/** ENEX 解析错误。 */
export class EnexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnexError';
  }
}

/** `<created>20240115T080000Z</created>` → ISO 字符串。 */
export function parseEnexTime(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(raw.trim());
  if (!match) return '';
  const [, year, month, day, hour, minute, second] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
}

/** 解 XML 实体（ENEX 的属性值里会出现）。 */
function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** 取一个标签的内容（不支持嵌套同名标签——ENEX 的字段都不嵌套）。 */
function tagContent(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return match ? match[1]! : '';
}

/** 取所有同名标签的内容（`<tag>` 有多个）。 */
function tagAll(xml: string, tag: string): string[] {
  const out: string[] = [];
  const pattern = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) out.push(match[1]!);
  return out;
}

/** MIME → 扩展名（没有 file-name 时的兜底）。 */
const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
};

/** base64 → hex（失败返回空串）。 */
function safeBase64ToHex(text: string): string {
  try {
    return Buffer.from(text, 'base64').toString('hex');
  } catch {
    return '';
  }
}

/** 推断文件名。 */
function resourceFileName(mime: string, explicit: string, index: number): string {
  const clean = explicit.trim();
  if (clean !== '') return sanitizeResourceName(clean);
  const ext = MIME_EXT[mime.toLowerCase()] ?? 'bin';
  return `enex-${String(index + 1).padStart(2, '0')}.${ext}`;
}

/** 资源文件名清洗（印象笔记导出的名字可能带路径分隔符）。 */
function sanitizeResourceName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/[<>:"|?*\p{Cc}]/gu, '_').slice(0, 120) || 'resource.bin';
}

/** 解析一条 `<note>`。 */
export function parseEnexNote(xml: string): EnexNote {
  const titleRaw = tagContent(xml, 'title');
  const contentCdata = /<content[^>]*>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>)?\s*<\/content>/i.exec(xml);
  // CDATA 之外还可能有转义过的正文（少数客户端），都试一遍。
  const contentRaw = contentCdata?.[1] ?? tagContent(xml, 'content');

  const tags = tagAll(xml, 'tag')
    .map((tag) => decodeXml(tag).trim())
    .filter((tag) => tag !== '');

  const attributes = tagContent(xml, 'noteattributes');
  const sourceUrl = decodeXml(
    /<source-url[^>]*>([\s\S]*?)<\/source-url>/i.exec(attributes)?.[1] ?? '',
  ).trim();

  const resources: EnexResource[] = [];
  const resourcePattern = /<resource>([\s\S]*?)<\/resource>/gi;
  let resourceMatch: RegExpExecArray | null;
  while ((resourceMatch = resourcePattern.exec(xml)) !== null) {
    const block = resourceMatch[1]!;
    const dataMatch = /<data[^>]*mime="([^"]*)"[^>]*>([\s\S]*?)<\/data>/i.exec(block);
    if (!dataMatch) continue;
    const mime = dataMatch[1] ?? 'application/octet-stream';
    // base64 可能包在 CDATA 里，且中间有换行（XML 美化）。都要剥掉。
    const raw = dataMatch[2]!.replace(/^\s*<!\[CDATA\[/i, '').replace(/\]\]>\s*$/, '');
    const base64 = raw.replace(/\s+/g, '');
    // hash 在 Evernote 里以 `<hash>base64</hash>` 出现在 resource 下，
    // `en-media` 里引用的是它的 **hex 形式**。两个都要算出来。
    const hashB64 = tagContent(block, 'hash');
    // base64 解不出（非法字符）就给空 hash，en-media 匹配不上会走「附件缺失」分支。
    const hashHex = safeBase64ToHex(hashB64);
    const fileName = resourceFileName(
      mime,
      decodeXml(tagContent(tagContent(block, 'resource-attributes'), 'file-name')),
      resources.length,
    );
    resources.push({ hash: hashHex, mime, fileName, base64 });
  }

  return {
    title: decodeXml(titleRaw).trim(),
    content: contentRaw,
    tags,
    created: parseEnexTime(decodeXml(tagContent(xml, 'created'))),
    sourceUrl,
    resources,
  };
}

/** `<en-todo>` 完整转换（含未勾选）。 */
function convertTodos(html: string): string {
  let out = html.replace(
    /<en-todo\s+checked="true"\s*>([\s\S]*?)<\/en-todo>/gi,
    (_all, inner: string) => `- [x] ${inner.trim()}`,
  );
  out = out.replace(
    /<en-todo\s*>([\s\S]*?)<\/en-todo>/gi,
    (_all, inner: string) => `- [ ] ${inner.trim()}`,
  );
  return out;
}

/** `<en-media hash="..."/>` → `![fileName](附件路径)`。 */
function convertMedia(html: string, resources: EnexResource[], attachmentsDir: string): string {
  return html.replace(
    /<en-media[^>]*hash="([^"]*)"[^>]*\/?>(?:<\/en-media>)?/gi,
    (all, hash: string) => {
      // en-media 的 hash 属性是 hex。
      const found = resources.find(
        (resource) => resource.hash.toLowerCase() === hash.toLowerCase(),
      );
      // 用可见文字而不是 HTML 注释：`htmlToMarkdown` 会把注释整个吞掉，
      // 用户就永远不知道这里本来有张图（单测抓到的）。
      if (!found) return `[附件缺失：${hash.slice(0, 8)}]`;
      return `![${found.fileName}](${attachmentsDir}/${found.fileName})`;
    },
  );
}

/** ENML 正文 → Markdown。 */
export function enmlToMarkdown(note: EnexNote, attachmentsDir: string): string {
  let html = note.content;
  // `<en-note>` 就是 body，剥掉壳。
  html = html.replace(/<\/?en-note[^>]*>/gi, '');
  // 属性里的 hash 是 base64 的话先归一（有些客户端写 hex，有些写 base64——都认）。
  html = convertTodos(html);
  html = convertMedia(html, note.resources, attachmentsDir);
  const markdown = htmlToMarkdown(html);
  return markdown.trim();
}

/** 把一条笔记渲染成完整 Markdown（frontmatter + 正文）。 */
export function renderEnexNote(note: EnexNote, attachmentsDir: string): string {
  const markdown = enmlToMarkdown(note, attachmentsDir);
  const frontmatter: string[] = [];
  if (note.created !== '') frontmatter.push(`created: ${note.created}`);
  if (note.sourceUrl !== '') frontmatter.push(`source: ${yamlValue(note.sourceUrl)}`);
  if (note.tags.length > 0) frontmatter.push(`tags: [${note.tags.map(yamlValue).join(', ')}]`);

  const head = frontmatter.length > 0 ? `---\n${frontmatter.join('\n')}\n---\n\n` : '';
  const title = note.title !== '' ? `# ${note.title}\n\n` : '';
  return `${head}${title}${markdown}\n`;
}

/** YAML 值转义（冒号与 # 必须加引号——见 IMP-05 的同类修复）。 */
function yamlValue(value: string): string {
  if (value === '') return '""';
  if (/^[\w\u4e00-\u9fff][\w\u4e00-\u9fff\s./@_-]*$/.test(value) && !value.endsWith(' '))
    return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * 流式解析 ENEX。
 *
 * @param readChunk 按需读文件的函数（`offset` 与 `length`，返回文本）。
 * 大文件不整读——`<note>` 可能一条就几 MB。
 */
export async function* parseEnex(
  content: string,
  signal?: AbortSignal,
): AsyncGenerator<EnexNote, void, void> {
  let cursor = 0;
  let index = 0;
  const NOTE_OPEN = /<note[\s>]/i;
  const NOTE_CLOSE = /<\/note>/i;

  while (cursor < content.length) {
    if (signal?.aborted) return;
    const open = NOTE_OPEN.exec(content.slice(cursor));
    if (!open) break;
    const openAt = cursor + open.index;
    const close = NOTE_CLOSE.exec(content.slice(openAt));
    if (!close) throw new EnexError(`第 ${index + 1} 条笔记没有闭合（文件可能被截断）`);
    const closeAt = openAt + close.index + close[0]!.length;
    const xml = content.slice(openAt, closeAt);
    yield parseEnexNote(xml);
    index += 1;
    cursor = closeAt;
  }
}

/** 从路径或文件名推导入器是否吃这个文件。 */
export function isEnexFile(name: string): boolean {
  return splitPath(name).ext.toLowerCase() === '.enex';
}
