/**
 * MCP 写工具（MCP-02）。
 *
 * 四个工具：`create_note` / `append_to_note` / `update_note` / `add_to_inbox`。
 *
 * ## 写工具比读工具危险得多，所以有额外约束
 *
 * | 约束 | 为什么 |
 * |---|---|
 * | `scope.readonly` 时全部拒绝 | 手册 09：默认只读，读写模式需要 Pro |
 * | `create_note` 不覆盖已有文件 | 外部 Agent 拿不准路径是否已存在，「自动覆盖」等于丢笔记 |
 * | `update_note` 只做**精确片段替换**，`old_text` 必须唯一命中 | 整篇覆盖的风险太高：Agent 看到的可能是旧版本，写回去就丢改动 |
 * | 每次写入前存快照 | 用户能回退（ED-06 的历史版本） |
 * | 写入带 `expected` 版本 | 与用户手动编辑并发时能检测到冲突 |
 *
 * ## 为什么不提供「整篇覆盖」
 *
 * Agent 的上下文里可能有几十分钟前的笔记内容。让它「整篇写回」等于用旧内容
 * 覆盖用户这段时间的所有编辑。`update_note` 的片段替换把影响范围限制在
 * 用户实际想要改的那几句上。
 */

import { resolveInVault, writeSnapshot } from '@zznote/core';

import { hideIfPrivate, isPrivateContent } from './privacy';
import { McpToolError, type ToolContext } from './tools';

/** 写工具的结果。 */
export interface WriteResult {
  /** 受影响的文件路径。 */
  path: string;
  /** 本次写入的字节数（字符数，UTF-16）。 */
  bytes: number;
  /** 说明（可直接给调用方看）。 */
  message: string;
}

/**
 * 写操作的前置检查：只读模式与 Pro 都要过。
 *
 * 两道检查分开是有意的：
 * - 只读模式是**用户的选择**（默认值），提示应该说「去设置里开权限」；
 * - 非 Pro 是**授权边界**，提示应该说「需要升级」。
 * 混成一句话会让用户不知道该去哪解决。
 */
function requireWritable(context: ToolContext): void {
  if (context.scope.readonly) {
    throw new McpToolError('当前为只读模式。写入需要用户在设置中开启读写权限。');
  }
  if (context.scope.pro !== true) {
    // 没有 `pro` 字段时（老调用方）按「允许」处理：MCP 进程拿不到授权状态时
    // 不该凭空拒绝，真正的边界在 App 的设置页。
    if (context.scope.pro === false) {
      throw new McpToolError('写入工具需要 Pro。请在应用中升级后重试。');
    }
  }
}

/** 校验路径在范围内（复用读工具的守卫）。 */
async function guardPath(context: ToolContext, path: string): Promise<string> {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized === '' || normalized.endsWith('/')) {
    throw new McpToolError('路径无效：需要一个文件路径。');
  }
  // 点开头的目录与 node_modules 永远不暴露（与读工具一致）。
  const segments = normalized.split('/');
  if (segments.some((segment) => segment.startsWith('.') || segment === 'node_modules')) {
    throw new McpToolError('路径不在允许范围内。');
  }
  if (!normalized.endsWith('.md') && !normalized.endsWith('.markdown')) {
    throw new McpToolError('只支持写入 Markdown 文件（.md / .markdown）。');
  }
  // `resolveInVault` 做 realpath 守卫，防 `..` 穿越与符号链接逃逸。
  await resolveInVault(context.vault.root, normalized);
  return normalized;
}

/** 校验是否在 include/exclude 范围内。 */
function inScope(context: ToolContext, path: string): boolean {
  const { include, exclude } = context.scope;
  for (const prefix of exclude) {
    if (prefix !== '' && (path === prefix || path.startsWith(`${prefix}/`))) return false;
  }
  if (include.length === 0) return true;
  return include.some(
    (prefix) => prefix === '' || path === prefix || path.startsWith(`${prefix}/`),
  );
}

/** 写前的统一检查。 */
async function prepare(context: ToolContext, path: string): Promise<string> {
  requireWritable(context);
  const normalized = await guardPath(context, path);
  if (!inScope(context, normalized)) {
    throw new McpToolError('该路径不在允许的范围内。');
  }
  return normalized;
}

/**
 * 新建笔记。
 *
 * 已存在则**报错**而不是覆盖——外部 Agent 对路径是否已存在常常判断错，
 * 自动覆盖等于静默丢笔记。
 */
export async function createNote(
  context: ToolContext,
  input: { path: string; content: string; frontmatter?: Record<string, string> },
): Promise<WriteResult> {
  const path = await prepare(context, input.path);

  const existing = await context.vault.read(path).catch(() => null);
  if (existing !== null) {
    // 私密笔记（`mcp: false`）也走这里：只说「已存在」，不泄露标题、内容或它是否私密。
    // 它没法做到与「不存在」不可区分（必须拒绝覆盖），这是唯一会暴露路径占用的写工具。
    throw new McpToolError(`文件已存在：${path}。请改用 append_to_note 或 update_note。`);
  }

  const body = withFrontmatter(input.content, input.frontmatter);
  await context.vault.write(path, body, { expected: null });
  await snapshotBefore(context, path, '');

  return { path, bytes: body.length, message: `已创建 ${path}` };
}

/**
 * 追加内容。
 *
 * `heading` 给出时追加到那个标题的**小节末尾**；否则追加到全文末尾。
 */
export async function appendToNote(
  context: ToolContext,
  input: { path: string; content: string; heading?: string },
): Promise<WriteResult> {
  const path = await prepare(context, input.path);

  const current = await context.vault.read(path);
  // 私密笔记（`mcp: false`）不能写：写成功与否本身就是探测内容的旁路。
  // 错误与「文件不存在」逐字相同，Agent 分不出这是私密笔记还是路径写错了。
  hideIfPrivate(current.content);
  const addition = input.content.trimEnd();
  if (addition === '') throw new McpToolError('追加内容为空。');

  const next =
    input.heading === undefined || input.heading === ''
      ? `${current.content.trimEnd()}\n\n${addition}\n`
      : appendUnderHeading(current.content, input.heading, addition);

  // 先存快照：用户能回退（ED-06 的历史版本）。
  await snapshotBefore(context, path, current.content);
  // `expected` 传当前版本：与用户手动编辑并发时能检测冲突。
  await context.vault.write(path, next, { expected: current.version });

  return { path, bytes: next.length, message: `已追加到 ${path}` };
}

/**
 * 精确片段替换。
 *
 * `old_text` **必须唯一命中**：命中 0 次说明 Agent 看到的是旧版本，
 * 命中多次说明它会误改到别处。两种情况都该拒绝而不是猜。
 */
export async function updateNote(
  context: ToolContext,
  input: { path: string; old_text: string; new_text: string },
): Promise<WriteResult> {
  const path = await prepare(context, input.path);

  if (input.old_text === '') throw new McpToolError('old_text 不能为空。');
  if (input.old_text === input.new_text)
    throw new McpToolError('old_text 与 new_text 相同，无需修改。');

  const current = await context.vault.read(path);
  // 必须在比对 old_text 之前拦：「没找到 / 命中几处」的提示会让 Agent 靠试探拼出私密笔记的内容。
  hideIfPrivate(current.content);
  const occurrences = countOccurrences(current.content, input.old_text);

  if (occurrences === 0) {
    throw new McpToolError('没有找到 old_text。笔记可能已被修改，请重新读取笔记后再试。');
  }
  if (occurrences > 1) {
    throw new McpToolError(
      `old_text 命中了 ${occurrences} 处，无法确定要改哪一处。请提供更长的上下文让它唯一。`,
    );
  }

  const next = current.content.replace(input.old_text, input.new_text);
  await snapshotBefore(context, path, current.content);
  await context.vault.write(path, next, { expected: current.version });

  return { path, bytes: next.length, message: `已修改 ${path}` };
}

/**
 * 追加到今天的收集箱。
 *
 * 与 ED-06 的「快速记录」写同一个文件（`收集箱/YYYY-MM-DD.md`），
 * 但**不依赖那边的实现**：MCP 进程是独立的，不该拉起主进程的服务。
 */
export async function addToInbox(
  context: ToolContext,
  input: { content: string; source?: string },
): Promise<WriteResult> {
  requireWritable(context);

  const content = input.content.trim();
  if (content === '') throw new McpToolError('内容为空。');

  const now = new Date(context.now?.() ?? Date.now());
  const day = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  const path = `收集箱/${day}.md`;

  const existing = await context.vault.read(path).catch(() => null);
  // 今天的收集箱被用户标成了 `mcp: false`：不往里写。这里的路径不是 Agent 选的，
  // 没有探测风险，直接说明原因，Agent 才知道这不是临时故障、不必重试。
  if (existing !== null && isPrivateContent(existing.content)) {
    throw new McpToolError('今天的收集箱已设为对外部 Agent 不可见，无法写入。');
  }
  const sourceNote =
    input.source === undefined || input.source === '' ? '' : `（来源：${input.source}）`;
  const line = `- ${content}${sourceNote}`;

  const next =
    existing === null ? `# ${day} 收集箱\n\n${line}\n` : `${existing.content.trimEnd()}\n${line}\n`;

  if (existing !== null) await snapshotBefore(context, path, existing.content);
  await context.vault.write(path, next, { expected: existing?.version ?? null });

  return { path, bytes: next.length, message: `已记入收集箱（${path}）` };
}

/**
 * 存快照。
 *
 * 失败**不影响写入**：历史版本是附加价值，存不进去不该让 Agent 的写操作失败。
 */
async function snapshotBefore(context: ToolContext, path: string, content: string): Promise<void> {
  if (content === '') return;
  try {
    // 必须静态导入 `writeSnapshot`（文件顶部），不要改回 `await import('@zznote/core')`：
    // esbuild 打 CJS 时，被动态引入的模块连同依赖子树（含 zod）会被包成懒初始化，
    // 而 MCP SDK 在模块顶层就调用 zod，打包产物因此启动即崩（MCP-04，ADR 0096）。
    await writeSnapshot(context.vault.root, path, content);
  } catch {
    // 忽略。
  }
}

/** 在一个标题的小节末尾追加。 */
function appendUnderHeading(markdown: string, heading: string, addition: string): string {
  const lines = markdown.split('\n');
  const target = heading.replace(/^#+\s*/, '').trim();

  // 找到标题行（允许任意级别）。
  const start = lines.findIndex((line) => {
    const match = /^(#+)\s+(.*)$/.exec(line);
    return match !== null && (match[2] ?? '').trim() === target;
  });
  if (start < 0) {
    throw new McpToolError(`没有找到标题「${target}」。`);
  }

  // 找到下一个同级或更高级标题（小节结束位置）。
  const level = (/^(#+)/.exec(lines[start]!)?.[1] ?? '#').length;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const match = /^(#+)\s+/.exec(lines[index]!);
    if (match && match[1]!.length <= level) {
      end = index;
      break;
    }
  }

  // 在小节末尾插入（去掉尾部空行再补一个空行）。
  let insertAt = end;
  while (insertAt > start + 1 && (lines[insertAt - 1] ?? '').trim() === '') insertAt -= 1;
  lines.splice(insertAt, 0, '', addition);

  return `${lines.join('\n').trimEnd()}\n`;
}

/** 加 frontmatter（已有则合并，值含特殊字符时加引号）。 */
function withFrontmatter(content: string, frontmatter?: Record<string, string>): string {
  if (!frontmatter || Object.keys(frontmatter).length === 0) {
    return content.endsWith('\n') ? content : `${content}\n`;
  }

  const body = content.startsWith('---') ? content : `${content}`;
  const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${yamlValue(value)}`);
  const header = ['---', ...lines, '---', ''].join('\n');
  return body.startsWith('---') ? body : `${header}${body.endsWith('\n') ? body : `${body}\n`}`;
}

/** YAML 值转义（冒号与 `#` 必须加引号，否则会被解析成嵌套/注释）。 */
function yamlValue(value: string): string {
  const safe = /^[\w\u4e00-\u9fff][\w\u4e00-\u9fff\s./@_-]*$/.test(value);
  if (safe && !value.endsWith(' ')) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** 统计子串出现次数（不重叠）。 */
function countOccurrences(text: string, needle: string): number {
  if (needle === '') return 0;
  let count = 0;
  let index = text.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = text.indexOf(needle, index + needle.length);
  }
  return count;
}
