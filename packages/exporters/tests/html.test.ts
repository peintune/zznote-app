/**
 * HTML 渲染（EXP-01）。
 *
 * 单独成文件：`export.test.ts` 已接近 400 行上限，而「mdast → HTML 标签」
 * 是纯渲染逻辑，与「导出流程」没有耦合，拆开后两边都更好读。
 */

import { describe, expect, it } from 'vitest';

import { parseForExport } from '../src/engine';
import { renderHtmlDocument } from '../src/html';

describe('renderHtmlDocument', () => {
  function render(markdown: string): string {
    return renderHtmlDocument(parseForExport(markdown), { title: '测试' }).html;
  }

  it('标题、段落、强调', () => {
    const html = render('# 一级\n\n**粗** *斜* ~~删~~ `码`\n');
    expect(html).toContain('<h1>一级</h1>');
    expect(html).toContain('<strong>粗</strong>');
    expect(html).toContain('<em>斜</em>');
    expect(html).toContain('<del>删</del>');
    expect(html).toContain('<code>码</code>');
  });

  it('六级标题都支持', () => {
    const html = render('###### 六\n');
    expect(html).toContain('<h6>六</h6>');
  });

  it('列表：有序带 start、无序、嵌套', () => {
    expect(render('5. a\n6. b\n')).toContain('<ol start="5">');
    expect(render('- a\n- b\n')).toContain('<ul>');
    expect(render('- a\n  - b\n')).toContain('<li>a\n<ul>');
  });

  it('任务列表渲染成 checkbox', () => {
    const html = render('- [x] 完成\n- [ ] 未完成\n');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('checked');
    expect(html).toContain('class="task"');
  });

  it('代码块保留语言与转义', () => {
    const html = render('```js\nconst a = "<b>";\n```\n');
    expect(html).toContain('<pre><code class="language-js">');
    expect(html).toContain('&quot;&lt;b&gt;&quot;');
  });

  it('表格含表头与对齐', () => {
    const html = render('| 左 | 右 |\n|:---|---:|\n| 1 | 2 |\n');
    expect(html).toContain('<thead>');
    expect(html).toContain('text-align:left');
    expect(html).toContain('text-align:right');
  });

  it('引用、分割线', () => {
    expect(render('> 引用\n')).toContain('<blockquote>');
    expect(render('---\n')).toContain('<hr>');
  });

  it('链接保留 href 与 title', () => {
    const html = render('[文字](https://a.com "标题")\n');
    expect(html).toContain('href="https://a.com"');
    expect(html).toContain('title="标题"');
  });

  it('图片：宽度语法转 width 属性', () => {
    const html = render('![图](a.png|240)\n');
    expect(html).toContain('width="240"');
    expect(html).toContain('src="a.png"');
  });

  it('图片：resolveImage 返回 data URI 时内联', () => {
    const result = renderHtmlDocument(parseForExport('![图](a.png)\n'), {
      title: 't',
      resolveImage: (src) => (src === 'a.png' ? 'data:image/png;base64,AAA' : null),
    });
    expect(result.html).toContain('data:image/png;base64,AAA');
    expect(result.inlinedImages).toBe(1);
    expect(result.missedImages).toBe(0);
  });

  it('图片：resolveImage 返回 null 时记 missed', () => {
    const result = renderHtmlDocument(parseForExport('![图](a.png)\n'), {
      title: 't',
      resolveImage: () => null,
    });
    expect(result.missedImages).toBe(1);
    expect(result.html).toContain('src="a.png"');
  });

  it('frontmatter 不进正文', () => {
    const html = render('---\ntitle: x\n---\n\n正文\n');
    expect(html).not.toContain('title: x');
    expect(html).toContain('正文');
  });

  it('输出是完整文档且自带样式', () => {
    const html = render('正文\n');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<style>');
    expect(html).toContain('@media print');
  });

  it('标题被转义（防注入）', () => {
    const html = renderHtmlDocument({ children: [] }, { title: '<script>' }).html;
    expect(html).toContain('<title>&lt;script&gt;</title>');
  });
});
