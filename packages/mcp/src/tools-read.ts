/**
 * MCP 的「读取类」工具（MCP-01）：列文件、看链接、标签、最近修改、扩展词。
 *
 * 从 `tools.ts` 拆出来：`tools.ts` 保留「范围白名单 + 路径守卫 + 搜索 + 读笔记」
 * 这条主链路（它是所有安全的入口），这部分是纯读取的补充工具，注意点不同。
 */

import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { filterNotPrivate, isPrivatePath, takeNotPrivate } from './privacy';
import { inScope, safeResolve, type ToolContext } from './tools';

/** `list_notes` 的一行。 */
export interface NoteEntry {
  path: string;
  title: string;
  size: number;
  mtime: number;
}

/**
 * `list_notes`：列文件。
 *
 * 用 `vault.list` 递归而不是走索引：用户刚建的文件可能还没进索引，
 * 而「列个目录」这件事本来就该看磁盘。代价是深目录会慢一点，用 `cursor` 分页。
 */
export async function listNotes(
  ctx: ToolContext,
  params: {
    folder?: string;
    recursive?: boolean;
    sort?: 'name' | 'modified';
    cursor?: string;
    limit?: number;
  },
): Promise<{ entries: NoteEntry[]; nextCursor: string | null }> {
  const folder = params.folder ?? '';
  if (folder !== '') await safeResolve(ctx, folder);

  const recursive = params.recursive ?? false;
  const limit = Math.min(params.limit ?? 100, 500);
  const offset = params.cursor === undefined ? 0 : Number.parseInt(params.cursor, 10) || 0;

  const collected: NoteEntry[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await ctx.vault.list(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!inScope(entry.path, ctx.scope)) continue;
      if (entry.kind === 'directory') {
        if (recursive) await walk(entry.path);
        continue;
      }
      if (!/\.(md|markdown)$/i.test(entry.path)) continue;
      collected.push({
        path: entry.path,
        title: (entry.path.split('/').pop() ?? entry.path).replace(/\.(md|markdown)$/i, ''),
        size: entry.size,
        mtime: entry.mtimeMs,
      });
    }
  };

  await walk(folder);

  if (params.sort === 'modified') collected.sort((a, b) => b.mtime - a.mtime);
  else collected.sort((a, b) => a.path.localeCompare(b.path));

  // 笔记级隐私（MCP-03）：先过滤再分页，否则 nextCursor 会泄露「后面还有几篇被藏起来的」。
  const visible = await filterNotPrivate(ctx, collected, (entry) => entry.path);
  const page = visible.slice(offset, offset + limit);
  const next = offset + limit < visible.length ? String(offset + limit) : null;
  return { entries: page, nextCursor: next };
}

/** `get_links` 的结果。 */
export interface LinksResult {
  path: string;
  outgoing: { target: string; kind: string }[];
  /** 已链接到本文的笔记。 */
  backlinks: { path: string; title: string; kind: string }[];
  /** 提到了本文标题/别名但没写成链接的。 */
  mentions: { path: string; phrase: string; line: number; text: string }[];
}

/** `get_links`：出链、反链、提而未链。 */
export async function getLinks(ctx: ToolContext, params: { path: string }): Promise<LinksResult> {
  const relPath = await safeResolve(ctx, params.path);
  const result = await ctx.vault.read(relPath);

  const phrases = [
    (relPath.split('/').pop() ?? relPath).replace(/\.(md|markdown)$/i, ''),
    ...(result.frontmatter.known.title ? [result.frontmatter.known.title] : []),
    ...(result.frontmatter.known.aliases ?? []),
  ];

  const backlinks = await ctx.indexer.backlinks(relPath, phrases);

  // 私密笔记不能靠「它链接了一篇公开笔记」「它提到了某个标题」暴露出来：
  // 反链的 `title` 和提及的 `text` 都是私密笔记的内容。
  const privacy = new Map<string, boolean>();
  const linked = await filterNotPrivate(
    ctx,
    backlinks.linked.filter((item) => inScope(item.path, ctx.scope)),
    (item) => item.path,
    privacy,
  );
  const mentioned = await filterNotPrivate(
    ctx,
    backlinks.mentioned.filter((item) => inScope(item.path, ctx.scope) && item.kind === 'text'),
    (item) => item.path,
    privacy,
  );

  return {
    path: relPath,
    outgoing: result.links.map((link) => ({
      target: link.target,
      kind: link.embed ? 'embed' : 'wiki',
    })),
    backlinks: linked.map((item) => ({ path: item.path, title: item.title, kind: item.kind })),
    mentions: mentioned.map((item) => ({
      path: item.path,
      phrase: item.phrase,
      line: item.line,
      text: item.text,
    })),
  };
}

/** 重算标签数量时，每个标签最多看多少篇、总共最多看多少个候选标签。 */
const TAG_FILES_CAP = 10_000;
const TAG_CANDIDATES_CAP = 5_000;

/**
 * `list_tags`：标签与数量。
 *
 * 数量只算**这次调用能看到的笔记**：范围之外的目录、`mcp: false` 的笔记都不计。
 * 直接用索引里的聚合会把它们的标签名和篇数一起带出来（MCP-03 之前它连
 * `exclude` 都不看），所以改成「取候选标签 → 逐个标签列出文件 → 过滤 → 重数」。
 *
 * 过滤只会让数量变少，所以候选按原始计数从高到低处理：已经凑够 `limit` 个、
 * 且下一个候选的原始计数已经小于当前第 `limit` 名时，后面的不可能入榜，直接停止，
 * 不必为了取前 200 个标签读完全库标签下的每个文件头。
 */
export async function listTags(
  ctx: ToolContext,
  params: { limit?: number },
): Promise<{ tags: { tag: string; count: number }[] }> {
  const limit = params.limit ?? 200;
  const candidates = await ctx.indexer.allTags(TAG_CANDIDATES_CAP);
  const privacy = new Map<string, boolean>();

  const counted: { tag: string; count: number }[] = [];
  for (const { tag, count: rawCount } of candidates) {
    if (counted.length >= limit) {
      counted.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
      counted.length = limit;
      if (rawCount < (counted[limit - 1]?.count ?? 0)) break;
    }
    const files = await ctx.indexer.filesByTag(tag, TAG_FILES_CAP);
    const inRange = files.filter((file) => inScope(file.path, ctx.scope));
    const visible = await filterNotPrivate(ctx, inRange, (file) => file.path, privacy);
    if (visible.length > 0) counted.push({ tag, count: visible.length });
  }

  counted.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return { tags: counted.slice(0, limit) };
}

/** `get_recent`：最近修改。 */
export async function getRecent(
  ctx: ToolContext,
  params: { days?: number; limit?: number },
): Promise<{ entries: NoteEntry[] }> {
  const days = Math.max(1, Math.min(params.days ?? 7, 365));
  const now = ctx.now?.() ?? Date.now();
  const since = now - days * 24 * 60 * 60 * 1000;
  const limit = Math.min(params.limit ?? 50, 200);

  const all: NoteEntry[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await ctx.vault.list(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!inScope(entry.path, ctx.scope)) continue;
      if (entry.kind === 'directory') {
        await walk(entry.path);
        continue;
      }
      if (!/\.(md|markdown)$/i.test(entry.path)) continue;
      if (entry.mtimeMs < since) continue;
      all.push({
        path: entry.path,
        title: (entry.path.split('/').pop() ?? entry.path).replace(/\.(md|markdown)$/i, ''),
        size: entry.size,
        mtime: entry.mtimeMs,
      });
    }
  };

  await walk('');
  all.sort((a, b) => b.mtime - a.mtime);
  // 笔记级隐私（MCP-03）：按时间顺序取前 limit 篇不私密的，凑够就停止读盘。
  return { entries: await takeNotPrivate(ctx, all, (entry) => entry.path, limit) };
}

/**
 * `expand_terms`：给外部 Agent 自己做多跳检索用的「扩展词 + 同标签邻居」。
 *
 * 不调 LLM（手册 09 说得很明确：让调用方的强模型自己当判定者，不消耗用户额度）。
 * 这里的「扩展」只是**统计性**的：同标签的笔记标题、共同出链目标。
 */
export async function expandTerms(
  ctx: ToolContext,
  params: { paths: string[]; exclude_terms?: string[] },
): Promise<{ terms: string[]; neighbors: { path: string; title: string; reason: string }[] }> {
  const exclude = new Set((params.exclude_terms ?? []).map((term) => term.toLowerCase()));
  const terms = new Set<string>();
  /** 出链目标单独收：它们是用户**明确写下的**，不该被下面的「短词过滤」挡掉。 */
  const linked = new Set<string>();
  const neighbors: { path: string; title: string; reason: string }[] = [];
  const seen = new Set<string>();
  const privacy = new Map<string, boolean>();

  for (const path of params.paths.slice(0, 20)) {
    let relPath: string;
    try {
      relPath = await safeResolve(ctx, path);
    } catch (error) {
      // 不存在的路径（Agent 手里的旧路径）一直是静默跳过；私密笔记与它不可区分，同样跳过。
      // 范围外、越界等其它错误照旧抛出。
      if (error instanceof ZzError && error.code === ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND) continue;
      throw error;
    }

    // ① 同标签邻居。
    const tags = await ctx.indexer.tagsOf(relPath);
    for (const tag of tags) {
      for (const file of await ctx.indexer.filesByTag(tag, 20)) {
        if (file.path === relPath || seen.has(file.path)) continue;
        if (!inScope(file.path, ctx.scope)) continue;
        // 笔记级隐私（MCP-03）：同标签邻居的路径和标题都是私密笔记的信息。
        if (await isPrivatePath(ctx, file.path, privacy)) continue;
        seen.add(file.path);
        neighbors.push({ path: file.path, title: file.title, reason: `同标签 #${tag}` });
      }
      terms.add(tag);
    }

    // ② 出链目标（这些标题往往是同一主题下的关键概念）。
    const result = await ctx.vault.read(relPath).catch(() => null);
    for (const link of result?.links ?? []) {
      const target = link.target.trim();
      if (target !== '') linked.add(target);
    }
  }

  /**
   * 短词过滤只作用于「统计出来的」标签，不作用于出链目标：
   * 中文单字标题（`乙`）是合法的链接目标，但作为检索扩展词太泛。
   */
  const merged = [
    ...[...linked].filter((term) => !exclude.has(term.toLowerCase())),
    ...[...terms].filter(
      (term) => Array.from(term).length >= 2 && !exclude.has(term.toLowerCase()),
    ),
  ];

  return {
    terms: [...new Set(merged)].slice(0, 50),
    neighbors: neighbors.slice(0, 50),
  };
}
