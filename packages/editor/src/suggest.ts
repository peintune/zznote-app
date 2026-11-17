/**
 * 双链联想与标签补全的候选排序（ED-05）。
 *
 * 纯函数：给「已输入的部分词」和「候选」，算出一份排好序、带命中区间的列表。
 * 抽出来的理由是**性能与正确性都要能单独验证**：手册 04 要求 `[[` 联想
 * 低于 100ms，而这条路径上唯一可能慢的是「每次都重新请求索引」——
 * 排序与过滤在这里做完，UI 只负责渲染，就能保证输入时不做多余工作。
 */

/** 一条候选。 */
export interface SuggestItem {
  /** 实际写入链接的值（笔记名或标签名）。 */
  value: string;
  /** 展示文本（可能与 value 不同，比如带上目录）。 */
  label: string;
  /** 次要说明，如目录路径。 */
  detail?: string;
  /** 匹配程度，越大越靠前。 */
  score: number;
  /** `label` 里命中的字符区间，用于高亮。 */
  ranges: { start: number; end: number }[];
}

/** 排序与过滤选项。 */
export interface SuggestOptions {
  /** 最多返回多少条。 */
  limit?: number;
  /** 是否允许「新建」这一条（`[[` 联想时说「新建某某」）。 */
  allowCreate?: boolean;
}

/**
 * 计算一次联想。
 *
 * 打分规则（从高到低）：
 * 1. 完全相同 → 1000
 * 2. 前缀匹配 → 800 - 长度差
 * 3. 词首匹配（每个词的开头，如 `prd` 命中 `Product Requirement Doc`）→ 600
 * 4. 子串匹配 → 400 - 位置
 * 5. 模糊（按顺序出现）→ 200
 *
 * 排序稳定：同分按 `value` 字典序，保证两次输入同样的词顺序一致。
 */
export function suggest(
  candidates: readonly { value: string; label: string; detail?: string }[],
  query: string,
  options: SuggestOptions = {},
): SuggestItem[] {
  const limit = options.limit ?? 20;
  const needle = query.trim().toLowerCase();

  const scored: SuggestItem[] = [];
  for (const candidate of candidates) {
    const haystack = candidate.label.toLowerCase();
    const { score, ranges } = scoreOne(haystack, needle);
    if (score <= 0) continue;
    scored.push({
      value: candidate.value,
      label: candidate.label,
      ...(candidate.detail === undefined ? {} : { detail: candidate.detail }),
      score,
      ranges,
    });
  }

  scored.sort((a, b) => (b.score === a.score ? a.value.localeCompare(b.value) : b.score - a.score));

  // 没命中任何候选时，给一条「新建」。这样用户输 `[[还不存在的笔记]]` 不必先退出菜单。
  if (scored.length === 0 && options.allowCreate === true && query.trim() !== '') {
    return [{ value: query.trim(), label: query.trim(), score: 1, ranges: [] }];
  }

  return scored.slice(0, limit);
}

/** 单个候选打分，并算出命中区间。 */
function scoreOne(
  haystack: string,
  needle: string,
): { score: number; ranges: SuggestItem['ranges'] } {
  if (needle === '') {
    // 没输入时全部按原顺序展示，靠 `rename` 的稳定排序保证一致。
    return { score: 1, ranges: [] };
  }

  if (haystack === needle) {
    return { score: 1000, ranges: [{ start: 0, end: haystack.length }] };
  }

  if (haystack.startsWith(needle)) {
    return {
      score: 800 - Math.min(haystack.length - needle.length, 200),
      ranges: [{ start: 0, end: needle.length }],
    };
  }

  // 词首匹配：`prd` → `Product Requirement Doc`。
  const initials = wordInitials(haystack);
  if (initials.startsWith(needle)) {
    return { score: 600, ranges: [] };
  }

  const index = haystack.indexOf(needle);
  if (index >= 0) {
    return {
      score: 400 - Math.min(index, 100),
      ranges: [{ start: index, end: index + needle.length }],
    };
  }

  // 模糊：needle 的字符按顺序出现（不要求连续）。
  const fuzzy = fuzzyRanges(haystack, needle);
  if (fuzzy) return { score: 200 - Math.min(fuzzy[0]!.start, 50), ranges: fuzzy };

  return { score: 0, ranges: [] };
}

/**
 * 词首字母：英文取每个词首字母，中文取每个字（中文没有「词首」概念，
 * 逐字匹配就等于子串匹配，交给前面那一步处理）。
 */
function wordInitials(text: string): string {
  const words = text.split(/[\s\-_/]+/).filter(Boolean);
  let out = '';
  for (const word of words) {
    const first = Array.from(word)[0];
    if (first) out += first;
  }
  return out;
}

/** 模糊匹配的命中区间；匹配不上返回 `null`。 */
function fuzzyRanges(haystack: string, needle: string): SuggestItem['ranges'] | null {
  const ranges: SuggestItem['ranges'] = [];
  let cursor = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor);
    if (found < 0) return null;
    const last = ranges[ranges.length - 1];
    if (last && last.end === found) last.end = found + 1;
    else ranges.push({ start: found, end: found + 1 });
    cursor = found + 1;
  }
  return ranges;
}

/**
 * 从「光标前的一段文本」里解析出双链的查询串。
 *
 * 返回 `null` 表示当前不在 `[[` 里面。只认**最近一个未闭合的 `[[`**——
 * `[[甲]] 与 [[乙` 里应该解析出 `乙`，而不是从 `甲]]` 那里开始。
 */
export function parseWikiQuery(textBeforeCursor: string): { query: string; start: number } | null {
  const open = textBeforeCursor.lastIndexOf('[[');
  if (open < 0) return null;

  const after = textBeforeCursor.slice(open + 2);
  // 里面有 `]]` 说明这个 `[[` 已经闭合了，光标不在链接内。
  if (after.includes(']]')) return null;
  // 换行说明跑出当前块了；双链不跨块。
  if (after.includes('\n')) return null;

  return { query: after, start: open };
}

/** `[[目标|显示]]` 拆成目标与显示文本。 */
export function splitWikiLink(raw: string): { target: string; display: string | null } {
  const pipe = raw.indexOf('|');
  if (pipe < 0) return { target: raw.trim(), display: null };
  return { target: raw.slice(0, pipe).trim(), display: raw.slice(pipe + 1).trim() || null };
}

/** 〔仅供测试〕判断两个高亮区间是否重叠，用于验证不重复标注。 */
export function rangesOverlap(
  a: { start: number; end: number }[],
  b: { start: number; end: number }[],
): boolean {
  return a.some((left) => b.some((right) => left.start < right.end && right.start < left.end));
}
