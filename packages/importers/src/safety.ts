/**
 * 导入的安全与命名规则（IMP-01）。
 *
 * 全是纯函数：不碰文件系统，只做判断与字符串处理。这样「防 zip 炸弹」「路径穿越」
 * 这类安全规则可以被直接单测，而不是埋在 IO 代码里靠人 review 保证。
 */

import type { ConflictPolicy, PlanItem } from './types';

/** 手册 06 的硬上限。 */
export const LIMITS = {
  /** 解压/导入后总大小上限：5GB。 */
  maxTotalBytes: 5 * 1024 * 1024 * 1024,
  /** 文件数上限：10 万。 */
  maxFiles: 100_000,
  /** 单个文件上限：200MB（再大的多半不是笔记）。 */
  maxFileBytes: 200 * 1024 * 1024,
  /** 目录深度上限：防止构造超深路径拖垮遍历。 */
  maxDepth: 32,
} as const;

/** 安全检查的结果。 */
export interface SafetyCheck {
  ok: boolean;
  /** 触发拒绝的原因；`ok === true` 时为空。 */
  reason?: string;
}

/**
 * 检查一个相对路径是否安全。
 *
 * 拒绝：绝对路径、盘符、`..` 穿越、空段、控制字符。
 * **不拒绝**中文与空格——笔记文件名里这些太常见。
 */
export function checkRelativePath(relPath: string): SafetyCheck {
  if (relPath.length === 0) return { ok: false, reason: '空路径' };
  if (relPath.length > 1024) return { ok: false, reason: '路径过长' };

  // Windows 盘符或 UNC。
  if (/^[a-zA-Z]:[\\/]/.test(relPath) || relPath.startsWith('\\\\')) {
    return { ok: false, reason: '绝对路径' };
  }
  // Unix 绝对路径。
  if (relPath.startsWith('/')) return { ok: false, reason: '绝对路径' };

  // 统一成分隔符后逐段检查。
  const segments = relPath.replace(/\\/g, '/').split('/');
  for (const segment of segments) {
    if (segment === '..') return { ok: false, reason: '路径穿越（..）' };
    // 控制字符会导致各种诡异行为，且正常文件名不会有。
    // 用码点判断而不是正则：控制字符写进正则字面量既难读，也会触发 no-control-regex。
    if (hasControlChar(segment)) return { ok: false, reason: '路径含控制字符' };
  }

  if (segments.length > LIMITS.maxDepth) return { ok: false, reason: '目录层级过深' };
  return { ok: true };
}

/**
 * 检查整批条目是否触发「zip 炸弹」类限制。
 *
 * 为什么按「总大小 + 文件数 + 深度」三个维度：单看任一维度都容易被绕过
 * （大量 1KB 小文件、少量 4GB 大文件、超深嵌套）。
 */
export function checkBatchLimits(entries: { path: string; size: number }[]): SafetyCheck {
  if (entries.length > LIMITS.maxFiles) {
    return { ok: false, reason: `文件数超过 ${LIMITS.maxFiles}（${entries.length}）` };
  }

  let total = 0;
  for (const entry of entries) {
    const pathCheck = checkRelativePath(entry.path);
    if (!pathCheck.ok) return { ok: false, reason: `${entry.path}：${pathCheck.reason}` };

    if (entry.size > LIMITS.maxFileBytes) {
      return { ok: false, reason: `${entry.path}：单文件超过 200MB` };
    }
    total += entry.size;
    if (total > LIMITS.maxTotalBytes) {
      return { ok: false, reason: '总大小超过 5GB' };
    }
  }

  return { ok: true };
}

/** 判断字符串里是否含控制字符（U+0000–U+001F）。 */
function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20) return true;
  }
  return false;
}

/** 文件名里需要清理的字符（各平台非法字符的并集）。 */
const ILLEGAL_FILENAME = /[<>:"|?*]/g;

/**
 * 把任意字符串净化成安全的文件名（不含扩展名）。
 *
 * 不做「音译/去中文」——中文文件名完全合法，没必要破坏用户的可读性。
 */
export function sanitizeFileName(name: string): string {
  const cleaned = Array.from(name)
    // 控制字符直接丢掉：正常文件名不会有，出现了多半是编码错误。
    .filter((char) => (char.codePointAt(0) ?? 0) >= 0x20)
    .join('')
    .replace(ILLEGAL_FILENAME, '-')
    // 结尾的点与空格在 Windows 上会被吞掉，导致「写进去但看不见」。
    .replace(/[. ]+$/, '')
    .trim();

  if (cleaned === '') return '未命名';

  // 保留字符数上限，避免超出文件系统限制。
  const chars = Array.from(cleaned);
  return chars.length > 120 ? chars.slice(0, 120).join('') : cleaned;
}

/** 拆出目录、主名、扩展名。 */
export function splitPath(relPath: string): { dir: string; base: string; ext: string } {
  const normalized = relPath.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  const dir = slash < 0 ? '' : normalized.slice(0, slash);
  const file = slash < 0 ? normalized : normalized.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  // `.gitignore` 这类以点开头的没有扩展名。
  if (dot <= 0) return { dir, base: file, ext: '' };
  return { dir, base: file.slice(0, dot), ext: file.slice(dot).toLowerCase() };
}

/**
 * 解析冲突：给定已存在的目标路径，按策略算出实际要写的路径。
 *
 * `rename` 策略生成 `名字 (1).md`、`名字 (2).md`…… 而不是加时间戳：
 * 时间戳既长又难读，而 `(1)` 是所有人都懂的「这是一个副本」。
 */
export function resolveConflict(
  targetPath: string,
  policy: ConflictPolicy,
  exists: (path: string) => boolean,
): { path: string; action: 'write' | 'skip' | 'renamed' } {
  if (!exists(targetPath)) return { path: targetPath, action: 'write' };
  if (policy === 'skip') return { path: targetPath, action: 'skip' };
  if (policy === 'overwrite') return { path: targetPath, action: 'write' };

  const { dir, base, ext } = splitPath(targetPath);
  for (let index = 1; index < 1000; index += 1) {
    const candidate = `${dir ? `${dir}/` : ''}${base} (${index})${ext}`;
    if (!exists(candidate)) return { path: candidate, action: 'renamed' };
  }
  // 1000 个副本还撞名，基本可以断定是异常输入；退回带时间戳的名字。
  const stamp = Date.now();
  return { path: `${dir ? `${dir}/` : ''}${base}-${stamp}${ext}`, action: 'renamed' };
}

/** 统计计划里的数量，避免每个导入器各写一遍。 */
export function summarize(items: PlanItem[]): {
  notes: number;
  attachments: number;
  bytes: number;
  conflicts: number;
} {
  let notes = 0;
  let attachments = 0;
  let bytes = 0;
  let conflicts = 0;

  for (const item of items) {
    if (item.kind === 'note') notes += 1;
    else attachments += 1;
    bytes += item.size;
    if (item.conflict) conflicts += 1;
  }

  return { notes, attachments, bytes, conflicts };
}

/**
 * 在 Markdown 内容里补 frontmatter 的 `source` 与 `imported`。
 *
 * 已经有 frontmatter 就**往里加字段**，而不是再套一层——两层 frontmatter 会让
 * 笔记库的解析器（CORE-01 的 `parseFrontmatter`）只认出第一层，用户会看到一堆乱码。
 */
export function withImportMeta(content: string, source: string, importerId: string): string {
  const date = new Date().toISOString().slice(0, 10);
  const lines = [
    `source: ${yamlString(source)}`,
    `imported: ${yamlString(`${importerId}@${date}`)}`,
  ];

  // 检测首部 `---\n...\n---`。
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  if (match) {
    const body = match[1] ?? '';
    const rest = content.slice(match[0].length);
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    // 已有同名字段时不重复添加（重复键在 YAML 里是错误）。
    const kept = lines.filter((line) => {
      const key = line.slice(0, line.indexOf(':'));
      return !new RegExp(`^${key}\\s*:`, 'm').test(body);
    });
    if (kept.length === 0) return content;
    return `---${eol}${body}${eol}${kept.join(eol)}${eol}---${eol}${rest}`;
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  return `---${eol}${lines.join(eol)}${eol}---${eol}${eol}${content}`;
}

/**
 * 把字符串写成 YAML 标量。
 *
 * 只在必要时加引号：路径里常出现 `:` 与空格，不加引号会被解析成映射。
 */
function yamlString(value: string): string {
  if (/^[\w./@+-]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** 从路径推目标目录名：`导入/<来源>-<日期>`（手册 06）。 */
export function suggestTargetDir(importerId: string, date = new Date()): string {
  const stamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  return `导入/${importerId}-${stamp}`;
}
