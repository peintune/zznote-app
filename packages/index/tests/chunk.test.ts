import { describe, expect, it } from 'vitest';

import { chunkMarkdown, chunkPlainText } from '../src/chunk';

describe('chunkMarkdown', () => {
  it('滤掉导入网页的导航和脚本，并保留正文行号', () => {
    const chunks = chunkMarkdown(
      '<nav>导航\n搜索菜单</nav>\n\n&lt;script&gt;跟踪代码&lt;/script&gt;\n\n真实正文。',
    );
    expect(chunks).toMatchObject([{ text: '真实正文。', startLine: 6, endLine: 6 }]);
  });

  it('按标题层级生成 heading_path，且行号跳过 frontmatter', () => {
    const text = [
      '---',
      'title: 测试',
      'tags: [ai]',
      '---',
      '# 第一章',
      '正文一',
      '',
      '## 1.2 小节',
      '正文二',
      '',
      '### 更深',
      '正文三',
    ].join('\n');
    const chunks = chunkMarkdown(text, { minChars: 1, maxChars: 800 });
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.map((chunk) => chunk.ord)).toEqual(chunks.map((_, i) => i));
    expect(chunks.some((chunk) => chunk.headingPath.includes('第一章 > 1.2 小节 > 更深'))).toBe(
      true,
    );
    const first = chunks[0];
    expect(first?.startLine).toBeGreaterThanOrEqual(5);
    expect(chunks.every((chunk) => chunk.endLine >= chunk.startLine)).toBe(true);
  });

  it('降噪：双链、嵌入、Markdown 链接、HTML 标签、行内代码不进检索文本', () => {
    const text = [
      '- [[目标笔记]] 和 ![[图片.png|300]]',
      '[显示文字](other.md) 与 `code` <b>加粗</b>',
      '> 引用一行',
      '| --- | --- |',
    ].join('\n');
    const joined = chunkMarkdown(text, { minChars: 1, maxChars: 800 })
      .map((chunk) => chunk.text)
      .join('\n');
    expect(joined).toContain('目标笔记');
    expect(joined).toContain('图片.png');
    expect(joined).toContain('显示文字');
    expect(joined).toContain('加粗');
    expect(joined).not.toContain('[[');
    expect(joined).not.toContain('<b>');
    expect(joined).not.toContain('other.md)');
  });

  it('代码块原样保留并标记 hasCode，章节切换不混块', () => {
    const text = ['# A', '段落 A', '```ts', 'const answer = 42;', '```', '', '# B', '段落 B'].join(
      '\n',
    );
    const chunks = chunkMarkdown(text, { minChars: 400, maxChars: 800 });
    expect(chunks.some((chunk) => chunk.hasCode)).toBe(true);
    expect(chunks.some((chunk) => chunk.text.includes('const answer = 42'))).toBe(true);
    const paths = chunks.map((chunk) => chunk.headingPath);
    expect(paths).toContain('A');
    expect(paths).toContain('B');
  });

  it('超长段落按句子切分，相邻块重叠一句，单句超长时硬切', () => {
    const sentence = '这是一段用于测试切块逻辑的中文句子。';
    const chunks = chunkMarkdown(sentence.repeat(80), { minChars: 200, maxChars: 200 });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => Array.from(chunk.text).length <= 260)).toBe(true);
    const overlapped = chunks.slice(1).some((chunk, index) => {
      const previous = chunks[index];
      return previous ? chunk.text.includes(sentence.trim()) : false;
    });
    expect(overlapped).toBe(true);

    const oneLongSentence = '甲'.repeat(500);
    const hard = chunkMarkdown(oneLongSentence, { minChars: 80, maxChars: 80 });
    expect(hard.length).toBeGreaterThan(1);
    expect(hard.every((chunk) => Array.from(chunk.text).length <= 80)).toBe(true);
  });

  it('CRLF、空文档、只有标题、无标点长句都能处理', () => {
    expect(chunkMarkdown('')).toEqual([]);
    expect(chunkMarkdown('# 只有标题\n')).toHaveLength(1);
    expect(chunkMarkdown('# 标题\r\n\r\n内容\r\n').length).toBeGreaterThan(0);
    const noPunctuation = '甲'.repeat(900);
    expect(chunkMarkdown(noPunctuation, { minChars: 200, maxChars: 300 }).length).toBeGreaterThan(
      1,
    );
  });

  it('代码围栏里的 # 不是标题，未闭合围栏也不吞掉后续内容', () => {
    const text = ['```', '# 伪标题', '```', '# 真标题', '正文'].join('\n');
    const chunks = chunkMarkdown(text, { minChars: 1, maxChars: 800 });
    expect(chunks.some((chunk) => chunk.headingPath === '真标题')).toBe(true);
    expect(chunks.some((chunk) => chunk.headingPath === '伪标题')).toBe(false);
    const unclosed = chunkMarkdown(['~~~', '内容 A', '```', '内容 B'].join('\n'), {
      minChars: 1,
      maxChars: 800,
    });
    expect(unclosed.length).toBeGreaterThan(0);
  });
});

describe('chunkPlainText', () => {
  it('去掉 script/style/HTML 标签与实体，按空行分段', () => {
    const text = [
      '<html><head><style>.x{color:red}</style></head>',
      '<body><script>alert(1)</script><p>第一段&nbsp;内容</p>',
      '',
      '第二段内容',
    ].join('\n');
    const joined = chunkPlainText(text, { minChars: 1, maxChars: 800 })
      .map((chunk) => chunk.text)
      .join('\n');
    expect(joined).toContain('第一段');
    expect(joined).toContain('第二段内容');
    expect(joined).not.toContain('alert');
    expect(joined).not.toContain('color:red');
    expect(joined).not.toContain('<p>');
  });

  it('空文本与纯空行返回空块列表', () => {
    expect(chunkPlainText('')).toEqual([]);
    expect(chunkPlainText('\n\n \n')).toEqual([]);
  });
});
