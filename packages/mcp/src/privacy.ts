/**
 * 笔记级隐私开关（MCP-03）。
 *
 * frontmatter 里写 `mcp: false` 的笔记，**不经 MCP 暴露**（手册 09）：
 * 搜不到、列不出、读不了、改不了，也不会出现在别的笔记的反链、提及、
 * 标签计数、同标签邻居里。目录级的范围白名单（`include`/`exclude`）管「哪些目录」，
 * 这里管「哪几篇」，两者叠加，任何一个说不行就不行。
 *
 * ## 设计约束
 *
 * 1. **判定读磁盘，不读索引。** MCP 进程不维护索引（索引由 App 维护，App 没运行时
 *    不会更新）。用户刚在笔记里加上 `mcp: false`，索引里还是旧的，读索引会在这段
 *    时间里泄露。所以每次都看文件头；`read_note` 等读整篇内容的工具直接用读到的
 *    那份字节判定，判定与返回是同一份内容。
 * 2. **读取与修改时，私密笔记和不存在的文件无法区分。** `read_note`、`get_links`、
 *    `append_to_note`、`update_note` 对私密笔记抛的错与对不存在文件抛的错逐字相同
 *    （测试逐字比对），Agent 不能靠措辞差异探测某个路径下有没有私密笔记。
 *    唯一例外是 `create_note`：它必须拒绝覆盖，只能回答「路径已被占用」，
 *    会暴露这个路径有文件，但不暴露标题、内容或它是不是私密笔记。
 * 3. **拿不准就隐藏。** 读不到文件头、frontmatter 太长没读完，都按私密处理：
 *    少给一篇笔记，比多泄露一篇好。
 *
 * ## `mcp` 的取值
 *
 * 只有明确的否定才隐藏：`false`、`no`、`off`、`0`（键名与字符串值不区分大小写，
 * 带不带引号都算）。`true`、没写、写成别的值都照常暴露，不让一个拼错的值悄悄把
 * 笔记从 Agent 眼里抹掉。只认**顶层**的 `mcp` 键，嵌套结构里的同名键不算。
 * 只对 `.md` / `.markdown` 生效：其它格式没有 frontmatter 这个概念。
 */

import { open } from 'node:fs/promises';

import { parseFrontmatter, type Vault } from '@zznote/core';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

/**
 * 隐私判定只需要笔记库（取路径、读文件头），不需要索引与范围。
 * 用最小结构类型而不是 `ToolContext`：`tools.ts` 要调用本模块，反过来再引用
 * `tools.ts` 会形成循环依赖。`ToolContext` 满足这个形状，调用方原样传即可。
 */
export interface PrivacyContext {
  vault: Pick<Vault, 'resolve'>;
}

/** 绝大多数 frontmatter 远小于它：先读这么多，够判定就不再读。 */
const SMALL_HEAD = 8 * 1024;
/** frontmatter 在 SMALL_HEAD 里没结束时的第二次读取上限，超过仍没结束按私密处理。 */
const LARGE_HEAD = 256 * 1024;
/** 并发读文件头的批大小（防止列大目录时同时打开成千上万个文件）。 */
const CHUNK = 32;

const OPENING_FENCE = /^\uFEFF?---[ \t]*\r?\n/;
const DENY_WORDS = new Set(['false', 'no', 'off', '0']);
/**
 * 逐行兜底：YAML 解析失败（同一份 frontmatter 里别处有语法错误）时 `data` 是空的，
 * 不能因此让一个明写了 `mcp: false` 的笔记露出来。只匹配第 0 列的键：块标量与
 * 嵌套内容必有缩进，不会被误判。引号只要求「有或没有」，不要求配对，
 * 解析失败的文件里引号配不配对本来就不可信。
 */
const DENY_LINE = /^mcp[ \t]*:[ \t]*['"]?(?:false|no|off|0)['"]?[ \t\r]*(?:#.*)?$/im;

function denies(value: unknown): boolean {
  if (value === false || value === 0) return true;
  return typeof value === 'string' && DENY_WORDS.has(value.trim().toLowerCase());
}

function isMarkdown(relPath: string): boolean {
  return /\.(md|markdown)$/i.test(relPath);
}

/**
 * 文本里的 frontmatter 是否把这篇笔记标成了对 MCP 不可见。
 *
 * @param complete `text` 是否是整个文件。只读了文件头时传 `false`：
 *   此时若以 `---` 开头却找不到结尾栅栏，说明 frontmatter 可能还没读完，
 *   看不到后面有没有 `mcp: false`，只能按私密处理。
 */
export function isPrivateContent(text: string, complete = true): boolean {
  const parsed = parseFrontmatter(text);
  if (!parsed.present) return !complete && OPENING_FENCE.test(text);
  const byData = Object.entries(parsed.data).some(
    ([key, value]) => key.toLowerCase() === 'mcp' && denies(value),
  );
  return byData || DENY_LINE.test(parsed.yamlText);
}

/** 读文件开头至多 `size` 字节；返回文本与「是否已读到文件末尾」。 */
async function readHead(
  absolute: string,
  size: number,
): Promise<{ text: string; complete: boolean }> {
  const handle = await open(absolute, 'r');
  try {
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return { text: buffer.toString('utf8', 0, bytesRead), complete: bytesRead < size };
  } finally {
    await handle.close();
  }
}

/**
 * 判断一个路径是不是私密笔记。任何失败（读不到、路径越界、符号链接逃逸）都返回
 * `true`：拿不准就隐藏。
 *
 * @param cache 同一次工具调用里复用，避免对同一个文件重复读盘。
 */
export async function isPrivatePath(
  ctx: PrivacyContext,
  relPath: string,
  cache?: Map<string, boolean>,
): Promise<boolean> {
  if (!isMarkdown(relPath)) return false;
  const cached = cache?.get(relPath);
  if (cached !== undefined) return cached;

  let result = true;
  try {
    const { absolute } = await ctx.vault.resolve(relPath);
    for (const size of [SMALL_HEAD, LARGE_HEAD]) {
      const { text, complete } = await readHead(absolute, size);
      const fenceOpen = OPENING_FENCE.test(text);
      // frontmatter 结束了、或整个文件已读完、或根本没有 frontmatter：都能下结论。
      if (parseFrontmatter(text).present || complete || !fenceOpen) {
        result = isPrivateContent(text, complete);
        break;
      }
    }
  } catch {
    result = true;
  }
  cache?.set(relPath, result);
  return result;
}

/** 保留不私密的项（保持原顺序）。 */
export async function filterNotPrivate<T>(
  ctx: PrivacyContext,
  items: readonly T[],
  pathOf: (item: T) => string,
  cache = new Map<string, boolean>(),
): Promise<T[]> {
  const kept: T[] = [];
  for (let start = 0; start < items.length; start += CHUNK) {
    const chunk = items.slice(start, start + CHUNK);
    const hidden = await Promise.all(chunk.map((item) => isPrivatePath(ctx, pathOf(item), cache)));
    chunk.forEach((item, index) => {
      if (!hidden[index]) kept.push(item);
    });
  }
  return kept;
}

/**
 * 按顺序取前 `limit` 个不私密的项，凑够就停（不必为了取前 50 篇读完一万篇的文件头）。
 */
export async function takeNotPrivate<T>(
  ctx: PrivacyContext,
  items: readonly T[],
  pathOf: (item: T) => string,
  limit: number,
  cache = new Map<string, boolean>(),
): Promise<T[]> {
  const kept: T[] = [];
  for (let start = 0; start < items.length && kept.length < limit; start += CHUNK) {
    const chunk = items.slice(start, start + CHUNK);
    const hidden = await Promise.all(chunk.map((item) => isPrivatePath(ctx, pathOf(item), cache)));
    for (const [index, item] of chunk.entries()) {
      if (!hidden[index] && kept.length < limit) kept.push(item);
    }
  }
  return kept;
}

/**
 * 与 `Vault.read` 读不存在的文件时抛的错误**完全一致**（同一个错误码、同一句消息）。
 * 私密笔记在读取侧要和「没有这个文件」无法区分。
 */
export function notReadable(): ZzError {
  return new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, 'file is not readable');
}

/** 已经读到手的整篇内容若是私密笔记，就当文件不存在。 */
export function hideIfPrivate(content: string): void {
  if (isPrivateContent(content)) throw notReadable();
}
