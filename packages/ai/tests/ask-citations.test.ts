/**
 * 引用解析（AI-05）。
 *
 * 这些测试的重点是**模型会编引用编号**。把越界编号渲染成可点击链接，
 * 用户点过去会跳到错误的笔记——比没有链接糟糕得多，因为他会以为那段话有出处。
 */

import { describe, expect, it } from 'vitest';

import {
  citationCoverage,
  parseCitations,
  parseIndexList,
  segmentAnswer,
  splitSentences,
  type CitationSource,
} from '../src/index';

const sources: CitationSource[] = [
  { index: 1, path: 'a.md', title: '甲', line: 10, snippet: '甲的内容' },
  { index: 2, path: 'b.md', title: '乙', line: 20, snippet: '乙的内容' },
];

describe('编号列表解析', () => {
  it('单个编号', () => {
    expect(parseIndexList('1')).toEqual([1]);
  });

  it('逗号分隔', () => {
    expect(parseIndexList('1,2')).toEqual([1, 2]);
    expect(parseIndexList('1、2')).toEqual([1, 2]);
  });

  it('区间展开', () => {
    expect(parseIndexList('1-3')).toEqual([1, 2, 3]);
    expect(parseIndexList('2–4')).toEqual([2, 3, 4]);
  });

  it('过大区间不展开（防内存打爆）', () => {
    // 模型偶尔会写 `[1-999]`。
    expect(parseIndexList('1-999')).toEqual([]);
  });

  it('0 与非法值被丢弃', () => {
    expect(parseIndexList('0')).toEqual([]);
    expect(parseIndexList('abc')).toEqual([]);
  });
});

describe('引用识别', () => {
  it('识别标准格式', () => {
    const citations = parseCitations('缓存策略决定命中率[1]。', sources);
    expect(citations).toHaveLength(1);
    expect(citations[0]).toMatchObject({ index: 1, raw: '[1]', source: sources[0] });
  });

  it('多个引用', () => {
    const citations = parseCitations('甲说 A[1]，乙说 B[2]。', sources);
    expect(citations.map((citation) => citation.index)).toEqual([1, 2]);
  });

  it('[1,2] 展开成两条', () => {
    const citations = parseCitations('两者都提到[1,2]。', sources);
    expect(citations.map((citation) => citation.index)).toEqual([1, 2]);
  });

  it('越界编号标记 source=null 而不是丢弃', () => {
    // 界面需要知道「这里模型给了个坏引用」。
    const citations = parseCitations('这句有出处[7]。', sources);
    expect(citations).toHaveLength(1);
    expect(citations[0]!.source).toBeNull();
  });

  it('不误伤 Markdown 链接文本', () => {
    // `[文字](url)` 里的方括号不是引用。
    const citations = parseCitations('见[文档](https://example.com)。', sources);
    expect(citations).toEqual([]);
  });

  it('不误伤脚注语法', () => {
    expect(parseCitations('这里有脚注[^1]。', sources)).toEqual([]);
  });
});

describe('渲染片段', () => {
  it('切成文字与引用交替', () => {
    const segments = segmentAnswer('甲的内容[1]和乙的内容[2]。', sources);
    expect(segments.map((segment) => segment.type)).toEqual([
      'text',
      'citation',
      'text',
      'citation',
      'text',
    ]);
    expect(segments[1]).toMatchObject({ type: 'citation', index: 1 });
  });

  it('越界引用退化成文字（保留原样）', () => {
    // 关键：不能让用户点到不存在的笔记。
    const segments = segmentAnswer('这句有出处[7]。', sources);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({ type: 'text', text: '这句有出处[7]。' });
  });

  it('混合有效与越界：只渲染有效的', () => {
    const segments = segmentAnswer('有效[1]无效[7]。', sources);
    const citations = segments.filter((segment) => segment.type === 'citation');
    expect(citations).toHaveLength(1);
    // 越界的 `[7]` 留在文字里。
    const texts = segments
      .filter((segment) => segment.type === 'text')
      .map((s) => s.text)
      .join('');
    expect(texts).toContain('[7]');
  });

  it('[1,2] 只渲染一次', () => {
    const segments = segmentAnswer('两者[1,2]。', sources);
    expect(segments.filter((segment) => segment.type === 'citation')).toHaveLength(1);
  });

  it('没有引用时整段是文字', () => {
    expect(segmentAnswer('没有引用的回答。', sources)).toEqual([
      { type: 'text', text: '没有引用的回答。' },
    ]);
  });

  it('拼回去等于原文（有效引用场景）', () => {
    const text = '前文[1]中段[2]后文。';
    const segments = segmentAnswer(text, sources);
    const joined = segments
      .map((segment) => (segment.type === 'text' ? segment.text : segment.raw))
      .join('');
    expect(joined).toBe(text);
  });
});

describe('引用覆盖率', () => {
  it('全部引用', () => {
    const coverage = citationCoverage('甲[1]。乙[2]。', sources);
    expect(coverage).toEqual({ total: 2, cited: 2, ratio: 1 });
  });

  it('部分引用', () => {
    const coverage = citationCoverage('甲[1]。乙没有出处。', sources);
    expect(coverage.cited).toBe(1);
    expect(coverage.total).toBe(2);
    expect(coverage.ratio).toBe(0.5);
  });

  it('越界引用不计入覆盖', () => {
    const coverage = citationCoverage('甲[7]。', sources);
    expect(coverage.cited).toBe(0);
  });

  it('空文本返回全零', () => {
    expect(citationCoverage('', sources)).toEqual({ total: 0, cited: 0, ratio: 0 });
  });
});

describe('切句', () => {
  it('中文按句号切', () => {
    expect(splitSentences('第一句。第二句。')).toEqual(['第一句。', '第二句。']);
  });

  it('问号与感叹号也切', () => {
    expect(splitSentences('是什么？是的！')).toEqual(['是什么？', '是的！']);
  });

  it('空行也切（段落）', () => {
    const result = splitSentences('第一段没有句号\n\n第二段');
    expect(result).toHaveLength(2);
  });

  it('单行换行不切（列表项是一个陈述）', () => {
    const result = splitSentences('- 第一条\n- 第二条');
    expect(result).toHaveLength(1);
  });
});
