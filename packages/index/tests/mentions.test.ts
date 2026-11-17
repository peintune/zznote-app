/**
 * 反链匹配（ED-05）。
 *
 * 重点验「什么算提到了」这类**判断**：链接 vs 纯文本、代码里的不算、
 * 长短语优先、自己提到自己不算。这些判断做错，反链面板要么全是噪音、
 * 要么把真正的关联漏掉，而且用户很难察觉——所以逐条断言。
 */

import { describe, expect, it } from 'vitest';

import {
  linkSpans,
  linkTargetsPath,
  maskCode,
  mentionsFromChunks,
  normalizeLinkTarget,
  noteBaseName,
} from '../src/mentions';

/** 造一块候选正文。 */
function chunk(text: string, path = '其他/笔记.md', startLine = 1) {
  return { path, text, startLine };
}

describe('目标归一化', () => {
  it('去掉标题锚点、扩展名与目录', () => {
    expect(normalizeLinkTarget('笔记')).toBe('笔记');
    expect(normalizeLinkTarget('笔记.md')).toBe('笔记');
    expect(normalizeLinkTarget('目录/笔记')).toBe('笔记');
    expect(normalizeLinkTarget('笔记#某标题')).toBe('笔记');
    expect(normalizeLinkTarget(' 笔记 ')).toBe('笔记');
  });

  it('主名比较：三种写法都指向同一篇', () => {
    const path = '我的/笔记.md';
    expect(linkTargetsPath('笔记', path)).toBe(true);
    expect(linkTargetsPath('笔记.md', path)).toBe(true);
    expect(linkTargetsPath('其他/笔记', path)).toBe(true);
    expect(linkTargetsPath('别的', path)).toBe(false);
  });

  it('noteBaseName 去目录去扩展名', () => {
    expect(noteBaseName('a/b/c.md')).toBe('c');
    expect(noteBaseName('c.markdown')).toBe('c');
    expect(noteBaseName('没有扩展名')).toBe('没有扩展名');
  });
});

describe('代码屏蔽', () => {
  it('围栏块整体变成空白，长度不变', () => {
    const text = '正文\n```\n目标笔记\n```\n后面';
    const masked = maskCode(text);
    expect(masked).toHaveLength(text.length);
    expect(masked.includes('目标笔记')).toBe(false);
    expect(masked.includes('正文')).toBe(true);
  });

  it('行内代码也屏蔽', () => {
    const masked = maskCode('看 `目标笔记` 这个词');
    expect(masked.includes('目标笔记')).toBe(false);
    expect(masked.includes('这个词')).toBe(true);
  });

  it('未闭合的围栏一直屏蔽到末尾（保守）', () => {
    const masked = maskCode('正文\n```\n目标笔记');
    expect(masked.includes('目标笔记')).toBe(false);
  });
});

describe('链接位置', () => {
  it('识别 [[目标]]、[[目标|显示]]、[[目标#标题]]、![[目标]]', () => {
    const spans = linkSpans('a [[甲]] b [[乙|显示]] c [[丙#标题]] d ![[丁]]');
    expect(spans.map((span) => span.target)).toEqual(['甲', '乙', '丙', '丁']);
  });
});

describe('提及抽取', () => {
  it('纯文本提到标题 → kind=text', () => {
    const hits = mentionsFromChunks([chunk('这里提到了目标笔记这个词')], ['目标笔记'], '自己.md');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.kind).toBe('text');
    expect(hits[0]!.phrase).toBe('目标笔记');
  });

  it('已写成 [[链接]] → kind=link', () => {
    const hits = mentionsFromChunks([chunk('见 [[目标笔记]] 一文')], ['目标笔记'], '自己.md');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.kind).toBe('link');
  });

  it('链接指向别人时不算「指向我」，但仍是提及', () => {
    const hits = mentionsFromChunks([chunk('见 [[别的笔记]]')], ['目标笔记'], '自己.md');
    // 没提到目标笔记的标题，就不该有结果。
    expect(hits).toHaveLength(0);
  });

  it('自己提到自己不算反链', () => {
    const hits = mentionsFromChunks(
      [chunk('目标笔记', '目标笔记.md')],
      ['目标笔记'],
      '目标笔记.md',
    );
    expect(hits).toHaveLength(0);
  });

  it('单字标题默认不参与匹配（噪音太大）', () => {
    expect(mentionsFromChunks([chunk('我 的 笔记')], ['我'], '自己.md')).toHaveLength(0);
  });

  it('minPhraseLength 可放宽到 1', () => {
    const hits = mentionsFromChunks([chunk('我 的 笔记')], ['我'], '自己.md', {
      minPhraseLength: 1,
    });
    expect(hits).toHaveLength(1);
  });

  it('长短语优先，同一段文字不重复报短词', () => {
    const hits = mentionsFromChunks(
      [chunk('产品需求文档很重要')],
      ['产品需求', '产品需求文档'],
      '自己.md',
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]!.phrase).toBe('产品需求文档');
  });

  it('行号按块的起始行 + 块内偏移算', () => {
    // 块从第 10 行开始，正文里第 3 行才出现目标。
    const hits = mentionsFromChunks(
      [chunk('一\n二\n目标笔记\n四', '其他.md', 10)],
      ['目标笔记'],
      '自己.md',
    );
    expect(hits[0]!.line).toBe(12);
  });

  it('text 字段是命中那一行（截断 200 字）', () => {
    const long = '目标笔记' + '字'.repeat(300);
    const hits = mentionsFromChunks([chunk(long)], ['目标笔记'], '自己.md');
    expect(hits[0]!.text.startsWith('目标笔记')).toBe(true);
    expect(Array.from(hits[0]!.text).length).toBeLessThanOrEqual(200);
  });

  it('每篇笔记的条数有上限', () => {
    const body = Array.from({ length: 30 }, () => '目标笔记').join('\n');
    const hits = mentionsFromChunks([chunk(body)], ['目标笔记'], '自己.md', { maxPerSource: 5 });
    expect(hits).toHaveLength(5);
  });

  it('代码块里的标题不算提及', () => {
    const hits = mentionsFromChunks([chunk('```\n目标笔记\n```')], ['目标笔记'], '自己.md');
    expect(hits).toHaveLength(0);
  });

  it('同一行同短语只留一条，link 优先', () => {
    const hits = mentionsFromChunks([chunk('目标笔记 与 [[目标笔记]]')], ['目标笔记'], '自己.md');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.kind).toBe('link');
  });

  it('结果按路径与行号排序', () => {
    const hits = mentionsFromChunks(
      [chunk('目标笔记', 'b.md', 5), chunk('目标笔记', 'a.md', 9)],
      ['目标笔记'],
      '自己.md',
    );
    expect(hits.map((hit) => hit.path)).toEqual(['a.md', 'b.md']);
  });

  it('没有短语时返回空（调用方不必特判）', () => {
    expect(mentionsFromChunks([chunk('目标笔记')], [], '自己.md')).toEqual([]);
  });
});
