/**
 * 范围白名单的路径比较（MCP-05）。
 *
 * ## 为什么要独立成文件，并且比较「规范形」而不是调用方写的字符串
 *
 * 之前 `inScope` 直接拿调用方传来的字符串和 `exclude` 前缀做逐字比较。实测有三种写法能绕过：
 *
 * | 绕过方式 | 条件 | 实测 |
 * |---|---|---|
 * | 大小写不同：`exclude: ['Private']`，读 `private/s.md` | 大小写不敏感的文件系统（macOS、Windows 默认） | 读到全文；写入也成功 |
 * | Unicode 归一化不同：`exclude` 是预组合的 `é`，读分解形式的 `é` | macOS 的 APFS/HFS+ 对两种形式等价 | 读到全文 |
 * | 符号链接：被允许的目录里放一个指向被排除目录的链接 | 任何平台 | `read_note('公开/link/s.md')` 读到全文 |
 *
 * 前两种是同一个原因：文件系统认为是同一个文件，而字符串比较认为不是。
 * 第三种是 `resolveInVault` 只检查「没有逃出笔记库」，不检查「落在哪个目录」。
 *
 * ## 做法
 *
 * 1. **词法规范形**（同步）：统一分隔符、去掉 `.` 与空段、Unicode NFC、小写。
 *    `exclude` 与 `include` 的前缀也用同一个函数处理，两边口径一致。
 * 2. **物理规范形**（异步，只对「路径会被真的打开」的工具）：对路径做 `realpath`，
 *    再换算回相对笔记库的路径，过一遍词法规范形。符号链接因此按它**真正指向的位置**判断。
 *
 * 小写在大小写**敏感**的文件系统（Linux）上会让 `Private` 与 `private` 两个不同的目录被当成一个，
 * 方向是「多藏」而不是「少藏」：宁可误藏一个同名异case的目录，也不漏。
 *
 * 搜索结果、列目录、反链这类批量路径由索引或 `readdir` 给出，不是调用方输入，
 * 只做词法检查即可；符号链接目录不会被 `vault.list` 当成目录递归进去。
 */

import { realpath } from 'node:fs/promises';
import path from 'node:path';

import type { Vault } from '@zznote/core';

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

/** 词法规范形：同一个文件的不同写法落到同一个字符串。 */
export function canonicalKey(relPath: string): string {
  return relPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .join('/')
    .normalize('NFC')
    .toLowerCase();
}

/** 前缀匹配（两边都已是规范形）。空前缀匹配一切。 */
function hasPrefix(key: string, prefix: string): boolean {
  if (prefix === '') return true;
  return key === prefix || key.startsWith(`${prefix}/`);
}

/** 范围里的前缀也过同一个规范化。 */
function prefixes(list: readonly string[]): string[] {
  return list.map((item) => canonicalKey(item));
}

/**
 * 同步判断：规范形是否落在范围内。
 *
 * 先看被隐藏的段（点开头、`node_modules`），再 exclude，再 include。
 * 这三条的顺序与含义和之前一致，变的只是比较用的字符串。
 */
export function inScopeKey(key: string, scope: McpScope): boolean {
  if (key.split('/').some((segment) => segment.startsWith('.') || segment === 'node_modules')) {
    return false;
  }
  if (prefixes(scope.exclude).some((prefix) => hasPrefix(key, prefix))) return false;
  const include = prefixes(scope.include);
  if (include.length > 0 && !include.some((prefix) => hasPrefix(key, prefix))) return false;
  return true;
}

/**
 * 异步判断：把路径解开符号链接之后再判断。
 *
 * 路径还不存在（新建笔记）时，对最近的存在的祖先目录做 `realpath`，
 * 再把剩下的段接回去，这样「在指向被排除目录的链接下新建文件」也会被拦住。
 * 解析失败（权限、循环链接）按**不在范围内**处理：拿不准就拒绝。
 */
export async function inScopePhysical(
  vault: Pick<Vault, 'root'>,
  relPath: string,
  scope: McpScope,
): Promise<boolean> {
  if (!inScopeKey(canonicalKey(relPath), scope)) return false;
  try {
    const rootReal = await realpath(vault.root);
    const absolute = path.resolve(vault.root, relPath);
    const real = await realpathOfExistingPart(absolute);
    const relative = path.relative(rootReal, real);
    // 解开符号链接后落到笔记库外：路径守卫会另行拒绝，这里同样按范围外处理。
    // 在 POSIX 上这一行是冗余的：库外的相对路径以 `..` 开头，会被「点开头的段」规则拦住。
    // 保留它是因为 Windows 上跨盘符时 `path.relative` 返回绝对路径（如 `D:\\x`），
    // 那种情况不会触发点开头规则。我没有 Windows 环境，这条分支没有被测试覆盖。
    if (relative.startsWith('..') || path.isAbsolute(relative)) return false;
    return inScopeKey(canonicalKey(relative), scope);
  } catch {
    return false;
  }
}

/** realpath 最近的存在的祖先，再把不存在的尾部接回去。 */
async function realpathOfExistingPart(absolute: string): Promise<string> {
  const tail: string[] = [];
  let cursor = absolute;
  for (;;) {
    try {
      const real = await realpath(cursor);
      return tail.length === 0 ? real : path.join(real, ...tail);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      const parent = path.dirname(cursor);
      if (parent === cursor) throw error;
      tail.unshift(path.basename(cursor));
      cursor = parent;
    }
  }
}
