/**
 * MCP 工具的实现（MCP-01，只读）。
 *
 * 这一层**不依赖 MCP SDK**：每个工具就是「收一个已校验的参数对象，返回一段结果」。
 * 好处是：
 * - 能脱离 SDK 单测（不必起 transport、不必模拟 JSON-RPC）；
 * - 越权检查（范围白名单、路径守卫）集中在一处，不会因为漏写某个工具而漏检。
 *
 * SDK 接线在 `server.ts`，那里只负责「注册工具 + 把结果转成 content」。
 */

import { resolveInVault, type Vault } from '@zznote/core';
import type { VaultIndexer } from '@zznote/index';

import { hideIfPrivate, isPrivatePath, notReadable } from './privacy';

/** 单次返回的默认字符上限（手册 09：20k，带分页 cursor）。 */
export const MAX_RESULT_CHARS = 20_000;

/**
 * 访问范围（手册 09 的「白名单」）。
 *
 * 空数组 = 不限制（但仍受 `.zznote`、`isIgnored` 与路径守卫约束）。
 * 排除项优先于包含项：`include: ['']` + `exclude: ['私密']` 是「除了私密全开」。
 */
export interface McpScope {
  include: string[];
  exclude: string[];
  /** 只读模式（默认）。写工具在这个模式下直接拒绝。 */
  readonly: boolean;
  /**
   * 是否有 Pro 授权（MCP-02）。
   *
   * `undefined` 表示「未知」——MCP 进程启动时 App 可能没在运行，
   * 拿不到授权状态。未知时**放行**，真正的边界在 App 设置页（那里有 ProGate）。
   * `false` 才明确拒绝。
   */
  pro?: boolean;
}

/** 默认范围：全库可读、排除 `.zznote`。 */
export const DEFAULT_SCOPE: McpScope = {
  include: [],
  exclude: [],
  readonly: true,
};

/** 越权/非法参数时抛的错误（消息可直接给调用方看）。 */
export class McpToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpToolError';
  }
}

/** 工具运行时依赖。 */
export interface ToolContext {
  vault: Vault;
  indexer: VaultIndexer;
  scope: McpScope;
  /** 当前时间（测试注入）。 */
  now?: () => number;
}

/**
 * 判断一个相对路径是否在允许范围内。
 *
 * 三条规则依次生效：
 * 1. `hidden` / `isIgnored` 的目录（`.zznote`、`.git`、`node_modules`…）永远不暴露；
 * 2. `exclude` 里的前缀一律拒绝；
 * 3. `include` 非空时必须落在某个前缀下。
 */
export function inScope(relPath: string, scope: McpScope): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const segments = normalized.split('/');
  // 以点开头的段（`.zznote`、`.git`）永远不暴露；`node_modules` 同理。
  // 不调 `core.isIgnored`：它要 (root, absolute) 两个参数，而这里只有相对路径。
  if (segments.some((segment) => segment.startsWith('.') || segment === 'node_modules'))
    return false;

  const matches = (prefix: string): boolean => {
    if (prefix === '') return true;
    const clean = prefix.replace(/\/$/, '');
    return normalized === clean || normalized.startsWith(`${clean}/`);
  };

  if (scope.exclude.some(matches)) return false;
  if (scope.include.length > 0 && !scope.include.some(matches)) return false;
  return true;
}

/**
 * 校验并解析路径（路径守卫 + 范围检查 + 笔记级隐私）。
 *
 * 所有按路径取内容的读工具都经过这里，笔记级隐私（MCP-03）因此不会
 * 因为新工具漏写一行而漏检。私密笔记抛的错与「文件不存在」逐字相同。
 */
export async function safeResolve(ctx: ToolContext, relPath: string): Promise<string> {
  if (relPath.trim() === '') throw new McpToolError('路径不能为空');
  if (!inScope(relPath, ctx.scope)) {
    throw new McpToolError('这个路径不在允许访问的范围内');
  }
  // 路径守卫：越界（`../`、绝对路径、符号链接逃逸）都会被拒。
  await resolveInVault(ctx.vault.root, relPath);
  if (await isPrivatePath(ctx, relPath)) throw notReadable();
  return relPath;
}

/** 截断到上限并给出「还有多少」的提示。 */
export function truncate(
  text: string,
  limit = MAX_RESULT_CHARS,
): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: text.slice(0, limit), truncated: true };
}

/** `search_notes` 的一次命中。 */
export interface NoteHit {
  path: string;
  title: string;
  snippet: string;
  score: number;
  mtime: number;
}

/**
 * `search_notes`：快速检索（不调 LLM）。
 *
 * 走 RET-01 的 `searchFiles`（文件级聚合 + 加分项），而不是块级 `search`：
 * 外部 Agent 要的是「哪几篇笔记相关」，不是「哪几个块相关」。
 */
export async function searchNotes(
  ctx: ToolContext,
  params: { query: string; folder?: string; tags?: string[]; limit?: number },
): Promise<{ hits: NoteHit[]; truncated: boolean }> {
  const limit = Math.min(params.limit ?? 10, 50);
  const results = await ctx.indexer.searchFiles(params.query, Math.max(limit * 3, 30));

  const hits: NoteHit[] = [];
  const privacy = new Map<string, boolean>();
  for (const result of results) {
    if (!inScope(result.path, ctx.scope)) continue;
    if (params.folder !== undefined && params.folder !== '') {
      const folder = params.folder.replace(/\/$/, '');
      if (result.path !== folder && !result.path.startsWith(`${folder}/`)) continue;
    }
    // 索引可能落后于磁盘（用户刚加上 `mcp: false`），所以看磁盘不看索引。
    if (await isPrivatePath(ctx, result.path, privacy)) continue;
    if (params.tags !== undefined && params.tags.length > 0) {
      const fileTags = await ctx.indexer.tagsOf(result.path);
      if (!params.tags.every((tag) => fileTags.includes(tag.replace(/^#/, '')))) continue;
    }

    hits.push({
      path: result.path,
      title: result.title,
      snippet: truncate(result.snippets[0]?.text ?? result.best.text, 400).text,
      score: Math.round(result.score * 1000) / 1000,
      mtime: 0,
      // mtime 从索引里拿不到，这里留 0；界面/Agent 需要时用 `list_notes` 的 sort=modified。
    });

    if (hits.length >= limit) break;
  }

  return { hits, truncated: hits.length >= limit };
}

/**
 * `read_note`：读原文，可按标题或行范围截取。
 *
 * 三种截取方式**互斥且优先级明确**：`heading` > `start_line/end_line` > 全文。
 * 同时给会以 `heading` 为准——那是最不容易出错的一种（用户说的是标题）。
 */
export async function readNote(
  ctx: ToolContext,
  params: { path: string; heading?: string; start_line?: number; end_line?: number },
): Promise<{
  path: string;
  frontmatter: Record<string, unknown>;
  content: string;
  startLine: number;
  endLine: number;
  truncated: boolean;
}> {
  const relPath = await safeResolve(ctx, params.path);
  const result = await ctx.vault.read(relPath);
  // 判定与返回用同一份字节：safeResolve 之后文件若刚被改成私密，这里仍拦得住。
  hideIfPrivate(result.content);
  const frontmatter = result.frontmatter.data;
  const body = result.frontmatter.body;
  const lines = body.split('\n');

  // frontmatter 会被 `parseFrontmatter` 从 body 里剥掉，所以行号要对齐到正文起点。
  const lineOffset =
    body === result.content
      ? 0
      : result.content.slice(0, result.content.length - body.length).split('\n').length - 1;

  let from = 0;
  let to = lines.length;

  if (params.heading !== undefined && params.heading !== '') {
    const range = headingRange(lines, params.heading);
    if (!range) throw new McpToolError(`没有找到标题「${params.heading}」`);
    from = range.from;
    to = range.to;
  } else if (params.start_line !== undefined || params.end_line !== undefined) {
    from = Math.max(0, (params.start_line ?? 1) - 1);
    to = params.end_line === undefined ? lines.length : Math.min(lines.length, params.end_line);
    if (to < from) throw new McpToolError('end_line 必须不小于 start_line');
  }

  const sliced = lines.slice(from, to).join('\n');
  const { text, truncated } = truncate(sliced);

  return {
    path: relPath,
    frontmatter,
    content: text,
    startLine: from + 1 + lineOffset,
    endLine: to + lineOffset,
    truncated,
  };
}

/**
 * 找某个标题的正文范围（到下一个同级或更高级标题为止）。
 *
 * 与大纲提取同一套规则：ATX 标题，跳过代码块内的 `#`。
 */
function headingRange(
  lines: readonly string[],
  heading: string,
): { from: number; to: number } | null {
  const wanted = heading.replace(/^#+\s*/, '').trim();
  let fence: string | null = null;
  let start = -1;
  let level = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (fence === null) fence = marker;
      else if (marker === fence) fence = null;
      continue;
    }
    if (fence) continue;

    const atx = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (!atx) continue;

    const text = (atx[2] ?? '').trim();
    if (start < 0) {
      if (text === wanted) {
        start = index + 1;
        level = atx[1]!.length;
      }
      continue;
    }

    // 遇到同级或更高级标题 → 结束。
    if (atx[1]!.length <= level) return { from: start, to: index };
  }

  return start < 0 ? null : { from: start, to: lines.length };
}
