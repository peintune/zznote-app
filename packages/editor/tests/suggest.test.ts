/**
 * 双链联想与候选排序（ED-05）。
 *
 * 手册 04 要求 `[[` 联想低于 100ms。这条路径的耗时几乎全在「拿候选」上
 * （索引 IPC 一次往返），所以**排序与过滤必须在本地一次算完**，
 * 不能每敲一个字都去问一次索引。这里把这些逻辑做成纯函数并单测。
 */

import { describe, expect, it } from 'vitest';

import { parseWikiQuery, splitWikiLink, suggest } from '../src/suggest';

const files = [
  { value: '产品需求文档', label: '产品需求文档', detail: '产品' },
  { value: '产品设计', label: '产品设计', detail: '产品' },
  { value: '周会记录', label: '周会记录', detail: '' },
  { value: 'Product Requirement Doc', label: 'Product Requirement Doc', detail: 'PRD' },
];

describe('suggest 打分', () => {
  it('完全相同排第一', () => {
    const items = suggest(files, '产品设计');
    expect(items[0]!.value).toBe('产品设计');
    expect(items[0]!.score).toBeGreaterThan(items[1]?.score ?? 0);
  });

  it('前缀匹配优先于子串匹配，同长度差时更短的排前', () => {
    const items = suggest(files, '产品');
    // 两条都是前缀；`产品设计`（长度 4）比 `产品需求文档`（长度 6）更接近查询。
    expect(items.map((item) => item.value)).toEqual(['产品设计', '产品需求文档']);
    expect(items[0]!.score).toBeGreaterThan(items[1]!.score);
  });

  it('英文词首匹配（prd → Product Requirement Doc）', () => {
    // 首字母缩写（Product Requirement Doc → prd）是笔记名里极常见的写法。
    const items = suggest(files, 'prd');
    expect(items).toHaveLength(1);
    expect(items[0]!.value).toBe('Product Requirement Doc');
  });

  it('完整前缀匹配优先于词首匹配', () => {
    const items = suggest(files, 'product');
    expect(items[0]!.value).toBe('Product Requirement Doc');
  });

  it('子串匹配带命中区间', () => {
    const items = suggest(files, '需求');
    expect(items).toHaveLength(1);
    expect(items[0]!.ranges).toEqual([{ start: 2, end: 4 }]);
  });

  it('模糊匹配按字符顺序', () => {
    const items = suggest(files, '产档');
    expect(items).toHaveLength(1);
    expect(items[0]!.value).toBe('产品需求文档');
  });

  it('完全不匹配时返回空', () => {
    expect(suggest(files, 'zzzz')).toEqual([]);
  });

  it('空查询返回全部（受 limit 限制）', () => {
    const items = suggest(files, '', { limit: 2 });
    expect(items).toHaveLength(2);
  });

  it('allowCreate 在无命中时给一条新建项', () => {
    const items = suggest(files, '全新的笔记', { allowCreate: true });
    expect(items).toHaveLength(1);
    expect(items[0]!.value).toBe('全新的笔记');
  });

  it('allowCreate 在有命中时不追加新建项', () => {
    const items = suggest(files, '周会', { allowCreate: true });
    expect(items).toHaveLength(1);
    expect(items[0]!.value).toBe('周会记录');
  });

  it('同分时按 value 字典序，保证顺序稳定', () => {
    const items = suggest(
      [
        { value: 'b', label: 'b' },
        { value: 'a', label: 'a' },
      ],
      '',
    );
    expect(items.map((item) => item.value)).toEqual(['a', 'b']);
  });
});

describe('parseWikiQuery', () => {
  it('识别未闭合的 [[', () => {
    expect(parseWikiQuery('看 [[产品')).toEqual({ query: '产品', start: 2 });
  });

  it('已闭合的链接不算', () => {
    expect(parseWikiQuery('看 [[产品]] 与 ')).toBeNull();
  });

  it('取最近一个 [[（前一个已闭合）', () => {
    const result = parseWikiQuery('[[甲]] 与 [[乙');
    expect(result?.query).toBe('乙');
  });

  it('没有 [[ 时返回 null', () => {
    expect(parseWikiQuery('普通文本')).toBeNull();
  });

  it('跨行时不认为是双链输入', () => {
    expect(parseWikiQuery('[[某处\n后面')).toBeNull();
  });
});

describe('splitWikiLink', () => {
  it('无显示文本', () => {
    expect(splitWikiLink('产品需求')).toEqual({ target: '产品需求', display: null });
  });

  it('带显示文本', () => {
    expect(splitWikiLink('产品需求|PRD')).toEqual({ target: '产品需求', display: 'PRD' });
  });

  it('空的显示文本视为没有', () => {
    expect(splitWikiLink('产品需求|')).toEqual({ target: '产品需求', display: null });
  });
});
