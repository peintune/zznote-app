/**
 * 重命名时的引用更新（CORE-02）。
 *
 * 目标：A.md 改名为 B.md 后，全库里所有指向 A 的引用都要更新，且**只改引用本身**，
 * 不碰正文其它部分、不碰代码块里的字面量。
 *
 * 覆盖五种写法（手册 03 / 12 的验收）：
 * - `[[A]]`              双链
 * - `[[A|x]]`            带显示文字
 * - `[[A#h]]`            带标题锚点
 * - `![[A]]`             嵌入（图片/笔记）
 * - `[x](A.md)`          Markdown 链接
 *
 * 设计要点：
 * - **基于 offset 的精确替换**，不做全文 `replace`——`replace` 会误伤正文里同名的词；
 * - 用 `parseLinks()` 的结果（它已屏蔽代码块），保证 `\`\`\`[[A]]\`\`\`` 不被改；
 * - 纯粹计算「新文本」，不落盘——调用方决定是否写、写哪些。
 */

import { parseLinks } from './links';

/** 一处需要改写的引用。 */
export interface ReferenceEdit {
  /** 文件相对路径。 */
  path: string;
  /** 原文本。 */
  before: string;
  /** 改后的文本。 */
  after: string;
  /** 改写了多少处。 */
  count: number;
  /** 每处改动的摘要，供「变更清单」展示。 */
  changes: { from: string; to: string; line: number }[];
}

/** 重命名或移动的映射。 */
export interface RenameMap {
  /** 旧的文件名（不含扩展名），例如 `旧标题`。 */
  fromName: string;
  /** 新的文件名（不含扩展名）。 */
  toName: string;
  /** 旧相对路径（含扩展名）。 */
  fromPath: string;
  /** 新相对路径（含扩展名）。 */
  toPath: string;
  /** 仅匹配限定到笔记库路径的引用。目录会匹配下面的路径。 */
  qualified?: 'file' | 'directory';
}

/** 正在扫描的一个文件。 */
export interface ScanTarget {
  path: string;
  content: string;
}

/**
 * 文件名比较时的候选集合。
 *
 * Obsidian 的双链可以省略路径与扩展名（`[[笔记]]` 能连到 `目录/笔记.md`），
 * 所以「指向 A 的引用」有多种写法需要同时命中。
 */
function aliasSet(map: RenameMap): Set<string> {
  const set = new Set<string>();

  const add = (value: string): void => {
    const trimmed = value.replace(/^\.\//, '').trim();
    if (!trimmed) return;
    set.add(trimmed);
    set.add(trimmed.replace(/\.(md|markdown)$/i, ''));
  };

  add(map.fromPath);
  add(map.fromPath.split('/').pop() ?? map.fromPath);
  add(map.fromName);
  return set;
}

/** 由两个路径构造映射。 */
export function buildRenameMap(fromPath: string, toPath: string): RenameMap {
  const nameOf = (path: string): string =>
    (path.split('/').pop() ?? path).replace(/\.(md|markdown)$/i, '');
  return {
    fromName: nameOf(fromPath),
    toName: nameOf(toPath),
    fromPath,
    toPath,
  };
}

/** 新名字的候选写法（用于决定替换成什么）。 */
function replacementFor(target: string, map: RenameMap): string {
  if (map.qualified) {
    const canonical = target.replace(/^\.\//, '');
    const next =
      map.qualified === 'directory'
        ? map.toPath + canonical.slice(map.fromPath.length)
        : /\.(md|markdown)$/i.test(map.fromPath) && canonical !== map.fromPath
          ? map.toPath.replace(/\.(md|markdown)$/i, '')
          : map.toPath;
    return target.startsWith('./') ? `./${next}` : next;
  }
  const isPath = target.includes('/');
  const hasExt = /\.(md|markdown)$/i.test(target);

  if (isPath) {
    return hasExt ? map.toPath : map.toPath.replace(/\.(md|markdown)$/i, '');
  }
  // 只写文件名时，保持原来的「有无扩展名」习惯。
  return hasExt ? (map.toPath.split('/').pop() ?? map.toName) : map.toName;
}

/** 引用是否指向被重命名的文件。 */
function matches(target: string, alias: Set<string>, map: RenameMap, source: string): boolean {
  const trimmed = target.replace(/^\.\//, '').trim();
  if (map.qualified) {
    if (target.startsWith('./') && source.includes('/')) return false;
    if (!target.startsWith('./') && !trimmed.includes('/')) return false;
    if (map.qualified === 'directory')
      return trimmed === map.fromPath || trimmed.startsWith(`${map.fromPath}/`);
    return trimmed === map.fromPath || trimmed === map.fromPath.replace(/\.(md|markdown)$/i, '');
  }
  return alias.has(trimmed);
}

/**
 * 计算单个文件里需要改写的引用。
 *
 * 返回 null 表示该文件没有指向目标的引用。
 */
export function rewriteReferences(
  path: string,
  content: string,
  map: RenameMap,
): ReferenceEdit | null {
  const alias = aliasSet(map);
  const edits: { start: number; end: number; text: string; from: string; to: string }[] = [];

  // 1) Obsidian 双链与嵌入：用 parseLinks（已屏蔽代码块）。
  for (const link of parseLinks(content)) {
    if (!matches(link.target, alias, map, path)) continue;

    const next = replacementFor(link.target, map);
    // raw 形如 `![[A#h|x]]`，把 target 那一段换掉，其余（!、#h、|x）原样保留。
    const at = link.raw.indexOf(link.target);
    if (at < 0) continue;
    const rewritten = link.raw.slice(0, at) + next + link.raw.slice(at + link.target.length);

    if (rewritten === link.raw) continue;
    edits.push({
      start: link.start,
      end: link.end,
      text: rewritten,
      from: link.raw,
      to: rewritten,
    });
  }

  // 2) Markdown 链接 `[x](A.md)` 与 `![x](A.png)`。
  // 单独扫一遍是因为 parseLinks 只管 `[[ ]]` 方言。
  const mdLink = /(!?)\[([^\]\n]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g;
  // Markdown links may be relative to the containing note. Batch mode rewrites
  // qualified wikilinks, whose destinations can be identified from the vault root.
  for (const match of map.qualified ? [] : content.matchAll(mdLink)) {
    const start = match.index ?? 0;
    const target = (match[3] ?? '').trim();
    // 去掉可能的锚点与查询串再比较。
    const [bare, anchor] = splitAnchor(target);
    if (!matches(bare, alias, map, path)) continue;

    const nextBare = replacementFor(bare, map);
    if (nextBare === bare) continue;

    const rewritten = `${match[1] ?? ''}[${match[2] ?? ''}](${nextBare}${anchor}${match[4] ?? ''})`;
    // 代码块里的字面量不该改：用 parseLinks 的 mask 结果判断位置是否在代码里。
    if (isInCode(content, start)) continue;

    edits.push({
      start,
      end: start + match[0].length,
      text: rewritten,
      from: match[0],
      to: rewritten,
    });
  }

  if (edits.length === 0) return null;

  // 按位置从后往前替换，避免 offset 失效。
  edits.sort((a, b) => b.start - a.start);
  let after = content;
  for (const edit of edits) {
    after = after.slice(0, edit.start) + edit.text + after.slice(edit.end);
  }

  const changes = edits
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((edit) => ({
      from: edit.from,
      to: edit.to,
      line: lineOf(content, edit.start),
    }));

  return { path, before: content, after, count: edits.length, changes };
}

/** 拆出 `#锚点` 与 `?查询`，返回 `[裸路径, 后缀]`。 */
function splitAnchor(target: string): [string, string] {
  const index = target.search(/[#?]/);
  if (index < 0) return [target, ''];
  return [target.slice(0, index), target.slice(index)];
}

/** 某个偏移是否落在代码块或行内代码里。 */
function isInCode(content: string, offset: number): boolean {
  // 复用 parseLinks 的屏蔽逻辑：如果该位置的字符被替换成空格，说明在代码里。
  // 这里用更直接的方式：统计 offset 之前的围栏数与反引号对。
  const before = content.slice(0, offset);
  const fences = before.match(/^\s{0,3}(`{3,}|~{3,})/gm) ?? [];
  if (fences.length % 2 === 1) return true;

  // 行内代码：该行内反引号个数为奇数，说明在代码里。
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineText = content.slice(lineStart, offset);
  const ticks = (lineText.match(/`/g) ?? []).length;
  return ticks % 2 === 1;
}

/** 偏移 → 行号（1 起）。 */
function lineOf(content: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < content.length; index += 1) {
    if (content[index] === '\n') line += 1;
  }
  return line;
}

/**
 * 扫描多个文件，返回所有需要改写的文件。
 *
 * 只返回**真正有改动**的文件，没有引用的文件不出现在结果里——
 * 这样变更清单不会被几百个「无变化」条目淹没。
 */
export function collectReferenceEdits(
  targets: readonly ScanTarget[],
  map: RenameMap,
): ReferenceEdit[] {
  const out: ReferenceEdit[] = [];
  for (const target of targets) {
    // 被重命名的文件本身不处理：它的内容是笔记正文，不是「指向自己」的引用。
    if (target.path === map.fromPath) continue;
    const edit = rewriteReferences(target.path, target.content, map);
    if (edit) out.push(edit);
  }
  return out;
}
