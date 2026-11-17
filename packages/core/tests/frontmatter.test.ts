import { describe, expect, it } from 'vitest';

import { parseFrontmatter, setFrontmatterFields } from '../src/frontmatter';

const ORIGINAL = [
  '---',
  'id: 01JD7EXAMPLE',
  'title: 旧标题',
  'tags: [ai, 读书]',
  'unknown:',
  '  nested: value # 保留这行注释',
  'custom: "原样"',
  '---',
  '# 正文',
  '',
  '内容 #标签',
  '',
].join('\n');

describe('parseFrontmatter', () => {
  it('无 frontmatter 时正文逐字节保留', () => {
    const text = '# 标题\r\n正文\r\n';
    const parsed = parseFrontmatter(text);
    expect(parsed.present).toBe(false);
    expect(parsed.body).toBe(text);
    expect(parsed.newline).toBe('\r\n');
  });

  it('读取约定字段与未识别字段', () => {
    const parsed = parseFrontmatter(ORIGINAL);
    expect(parsed.present).toBe(true);
    expect(parsed.known.title).toBe('旧标题');
    expect(parsed.known.tags).toEqual(['ai', '读书']);
    expect(parsed.data.unknown).toEqual({ nested: 'value' });
    expect(parsed.data.custom).toBe('原样');
    expect(parsed.body).toBe('# 正文\n\n内容 #标签\n');
  });
});

describe('setFrontmatterFields 规则 10：不改写未识别字段', () => {
  it('只替换目标键的值区域，其余字节不动', () => {
    const updated = setFrontmatterFields(ORIGINAL, { title: '新标题' });
    expect(updated).toBe(ORIGINAL.replace('title: 旧标题', 'title: "新标题"'));
    expect(parseFrontmatter(updated).known.title).toBe('新标题');
  });

  it('追加新字段且保持原有块结构与正文', () => {
    const updated = setFrontmatterFields(ORIGINAL, { summary: '摘要' });
    expect(updated).toBe(ORIGINAL.replace('---\n# 正文', 'summary: "摘要"\n---\n# 正文'));
    expect(parseFrontmatter(updated).known.summary).toBe('摘要');
    expect(parseFrontmatter(updated).known.id).toBe('01JD7EXAMPLE');
  });

  it('一次改多个键时偏移不会串位', () => {
    const updated = setFrontmatterFields(ORIGINAL, { title: '新标题', id: 'NEW' });
    expect(updated).toBe(
      ORIGINAL.replace('id: 01JD7EXAMPLE', 'id: "NEW"').replace('title: 旧标题', 'title: "新标题"'),
    );
  });

  it('空 patch 返回逐字节一致的原文', () => {
    expect(setFrontmatterFields(ORIGINAL, {})).toBe(ORIGINAL);
  });

  it('CRLF 文件保持 CRLF 与未知字段', () => {
    const text = '---\r\ntitle: 旧\r\nunknown: 保留\r\n---\r\n# 正文\r\n';
    const updated = setFrontmatterFields(text, { title: '新' });
    expect(updated).toBe('---\r\ntitle: "新"\r\nunknown: 保留\r\n---\r\n# 正文\r\n');
    expect(updated).not.toContain('title: "新"\n');
  });

  it('没有 frontmatter 时才新建，且正文原样', () => {
    const text = '# 正文\n';
    const updated = setFrontmatterFields(text, { tags: ['ai'] });
    expect(updated).toBe('---\ntags: ["ai"]\n---\n# 正文\n');
    expect(parseFrontmatter(updated).known.tags).toEqual(['ai']);
  });

  it('frontmatter 不是映射时拒绝改写，不破坏用户文件', () => {
    expect(() => setFrontmatterFields('---\n- a\n- b\n---\n正文', { title: 'x' })).toThrowError(
      expect.objectContaining({ code: 'ZZ_INVALID_INPUT' }),
    );
  });
});
