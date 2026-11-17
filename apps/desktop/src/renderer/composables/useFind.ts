/**
 * 查找/替换的匹配逻辑（ED-02）。
 *
 * 抽出来是为了让 `FindReplace.vue` 只剩模板与样式，
 * 同时让「正则构建 / 命中统计 / 单次替换」这些容易出错的逻辑可被单独推理。
 */

import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';

export interface MatcherState {
  regex: RegExp | null;
  error: string | null;
}

export interface FindApi {
  query: Ref<string>;
  replacement: Ref<string>;
  useRegex: Ref<boolean>;
  caseSensitive: Ref<boolean>;
  showReplace: Ref<boolean>;
  current: Ref<number>;
  matcher: ComputedRef<MatcherState>;
  /** 命中位置的字符偏移列表。 */
  matches: ComputedRef<number[]>;
  /** 跳下一个/上一个，返回应滚动到的偏移；无命中时返回 null。 */
  next: () => number | null;
  prev: () => number | null;
  /** 把第一处（当前游标）命中替换掉，返回新全文；不可替换时返回 null。 */
  replaceOne: (source: string) => string | null;
  /** 全部替换，返回新全文；不可替换时返回 null。 */
  replaceAll: (source: string) => string | null;
}

/** 把字面量转义成正则源码。 */
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从查询构造正则。
 * - 非正则模式按字面量转义；
 * - 始终带 `g`（要统计全部命中），大小写按开关。
 */
export function buildMatcher(
  query: string,
  useRegex: boolean,
  caseSensitive: boolean,
): MatcherState {
  if (!query) return { regex: null, error: null };

  const pattern = useRegex ? query : escapeRegex(query);
  const flags = caseSensitive ? 'g' : 'gi';

  try {
    return { regex: new RegExp(pattern, flags), error: null };
  } catch (caught) {
    return { regex: null, error: caught instanceof Error ? caught.message : String(caught) };
  }
}

/**
 * 收集全部命中偏移。
 *
 * 零宽匹配（如 `^` 或 `a*`）会让 `exec` 死循环，必须手动前进一格；
 * 上限 5000 条，避免超长文档把界面卡住。
 */
export function collectMatches(source: string, regex: RegExp | null): number[] {
  if (!regex) return [];

  const out: number[] = [];
  regex.lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(source);
  while (match) {
    out.push(match.index);
    if (match[0].length === 0) regex.lastIndex += 1;
    if (out.length >= 5000) break;
    match = regex.exec(source);
  }
  return out;
}

/** 替换第 `offset` 处的第一处命中。 */
export function replaceAt(
  source: string,
  offset: number,
  regex: RegExp,
  replacement: string,
): string {
  // 用 `y`（sticky）在指定位置精确匹配，避免 `^` 之类锚点语义被破坏。
  const sticky = new RegExp(regex.source, `${regex.flags.replace('g', '')}y`);
  sticky.lastIndex = offset;
  const hit = sticky.exec(source);
  if (!hit) return source;
  return source.slice(0, offset) + replacement + source.slice(offset + hit[0].length);
}

export function useFind(source: Ref<string>): FindApi {
  const query = ref('');
  const replacement = ref('');
  const useRegex = ref(false);
  const caseSensitive = ref(false);
  const showReplace = ref(false);
  const current = ref(0);

  const matcher = computed(() => buildMatcher(query.value, useRegex.value, caseSensitive.value));
  const matches = computed(() => collectMatches(source.value, matcher.value.regex));

  // 查询条件变化时把游标归零，否则可能指向越界位置。
  watch([query, useRegex, caseSensitive], () => {
    current.value = 0;
  });

  function next(): number | null {
    const list = matches.value;
    if (list.length === 0) return null;
    current.value = (current.value + 1) % list.length;
    return list[current.value] ?? null;
  }

  function prev(): number | null {
    const list = matches.value;
    if (list.length === 0) return null;
    current.value = (current.value - 1 + list.length) % list.length;
    return list[current.value] ?? null;
  }

  function replaceOne(text: string): string | null {
    const regex = matcher.value.regex;
    const offset = matches.value[current.value];
    if (!regex || offset === undefined) return null;
    return replaceAt(text, offset, regex, replacement.value);
  }

  function replaceAll(text: string): string | null {
    const regex = matcher.value.regex;
    if (!regex) return null;
    return text.replace(regex, replacement.value);
  }

  return {
    query,
    replacement,
    useRegex,
    caseSensitive,
    showReplace,
    current,
    matcher,
    matches,
    next,
    prev,
    replaceOne,
    replaceAll,
  };
}
