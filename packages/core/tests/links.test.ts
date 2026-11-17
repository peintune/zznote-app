import { describe, expect, it } from 'vitest';

import { parseLinks, parseTags } from '../src/links';

describe('parseLinks：Obsidian 双链与嵌入', () => {
  const text = [
    '[[笔记]] 和 [[笔记#标题]] 和 [[笔记|显示文字]]',
    '![[图片.png]] 与 ![[图片.png|300]]',
    '`[[行内代码]]`',
    '```md',
    '[[代码块]]',
    '```',
    '',
  ].join('\n');

  it('解析普通链接、标题、别名与嵌入，代码块里的不算', () => {
    const links = parseLinks(text);
    expect(links).toHaveLength(5);
    expect(links[0]).toMatchObject({ target: '笔记', embed: false, heading: null });
    expect(links[1]).toMatchObject({ target: '笔记', heading: '标题' });
    expect(links[2]).toMatchObject({ target: '笔记', display: '显示文字' });
    expect(links[3]).toMatchObject({ target: '图片.png', embed: true });
    expect(links[4]).toMatchObject({ target: '图片.png', embed: true, display: '300' });
  });

  it('raw 能切回原文对应片段', () => {
    for (const link of parseLinks(text)) {
      expect(text.slice(link.start, link.end)).toBe(link.raw);
    }
  });

  it('没有链接时返回空数组', () => {
    expect(parseLinks('# 只有正文\n')).toEqual([]);
  });
});

describe('parseTags：正文标签与 frontmatter 标签', () => {
  it('解析中文、层级与相邻标签，排除标题、色值和 URL 锚点', () => {
    const text = '#标签 #父/子 #a #b #fff #123456 # 这是标题\nhttps://example.com/#anchor\n';
    const tags = parseTags(text);
    expect(tags.map((tag) => tag.tag)).toEqual(['标签', '父/子', 'a', 'b']);
    expect(tags.every((tag) => tag.source === 'body')).toBe(true);
  });

  it('代码块与行内代码里的 # 不算标签', () => {
    const text = '`#代码`\n```\n#块代码\n```\n#真标签\n';
    expect(parseTags(text).map((tag) => tag.tag)).toEqual(['真标签']);
  });

  it('合并 frontmatter 的 tags', () => {
    const tags = parseTags('正文', ['ai', '读书']);
    expect(tags).toHaveLength(2);
    expect(tags.every((tag) => tag.source === 'frontmatter')).toBe(true);
  });

  /*
    IDX-03：以下几条来自对真实笔记库索引的实测。
    work 库里最多的「标签」是 `/`（1.4 万次），md 里的目录锚点 `](#security)` 排第二梯队。
  */
  it('Markdown 链接目标 (#锚点) 不是标签，行内的 (#标签) 仍是', () => {
    const text = '* [安全](#security)\n* [构建](#building-nodejs)\n括号里提一下(#真标签)。';
    expect(parseTags(text).map((tag) => tag.tag)).toEqual(['真标签']);
  });

  it('图片与引用式链接的锚点同样不算', () => {
    expect(parseTags('![图](#fig-1) 和 [说明](#note-2)').map((tag) => tag.tag)).toEqual([]);
  });

  it('纯符号不是标签：#/ #- #_ 都丢弃', () => {
    expect(parseTags('路由 #/ 是首页，#- 和 #_ 也不是').map((tag) => tag.tag)).toEqual([]);
  });

  it('有字母或数字的层级标签保留：#父/子、#a-b', () => {
    expect(parseTags('#父/子 #a-b #x_y').map((tag) => tag.tag)).toEqual(['父/子', 'a-b', 'x_y']);
  });

  it('标签位置仍然精确（供 CORE-02 重命名替换用）', () => {
    const text = '前面 [链接](#skip) 后面 #留下';
    const [tag] = parseTags(text);
    expect(tag?.tag).toBe('留下');
    expect(text.slice(tag?.start, tag?.end)).toBe('#留下');
  });
});
