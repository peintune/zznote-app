/**
 * HTML → Markdown 转换（IMP-02）。
 *
 * 拆出来的原因：`importers.test.ts` 超过 400 行上限，而「转换正确性」
 * （标题、列表、表格、代码块、实体）与「导入流程」是两件独立的事。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { convertHtml } from '../src/html-importer';
import { htmlTitle, htmlToMarkdown, rewriteLocalImages } from '../src/html-markdown';
import { decodeEntities, parseHtml } from '../src/html-parse';
import { cleanup } from './helpers';

afterEach(cleanup);

describe('parseHtml', () => {
  it('解析嵌套标签与文本', () => {
    const tree = parseHtml('<div><p>你好 <strong>世界</strong></p></div>');
    const div = tree.children[0]!;
    expect(div.tag).toBe('div');
    expect(div.children[0]!.tag).toBe('p');
    expect(div.children[0]!.children[1]!.tag).toBe('strong');
  });

  it('丢弃 script 与 style 的内容', () => {
    const tree = parseHtml('<div><script>alert(1)</script><style>.a{}</style>正文</div>');
    expect(JSON.stringify(tree)).not.toContain('alert');
    expect(JSON.stringify(tree)).not.toContain('.a{');
  });

  it('自闭合与 void 标签不入栈', () => {
    const tree = parseHtml('<p>a<br>b<img src="x"></p><p>c</p>');
    const p = tree.children[0]!;
    // br 与 img 是 sibling，p 应该正常闭合
    expect(p.children.map((child) => child.tag)).toEqual(['#text', 'br', '#text', 'img']);
    expect(tree.children[1]!.tag).toBe('p');
  });

  it('属性值里的 > 不会提前结束标签', () => {
    const tree = parseHtml('<a title="a > b" href="x">文字</a>');
    expect(tree.children[0]!.attrs['title']).toBe('a > b');
  });

  it('注释被跳过', () => {
    const tree = parseHtml('<p>a<!-- 隐藏 -->b</p>');
    expect(JSON.stringify(tree)).not.toContain('隐藏');
  });
});

describe('decodeEntities', () => {
  it('常见实体', () => {
    expect(decodeEntities('&lt;a&gt; &amp; &quot;q&quot; &nbsp;')).toBe('<a> & "q"  ');
  });

  it('数字实体与十六进制', () => {
    expect(decodeEntities('&#20013;&#x6587;')).toBe('中文');
  });
});

describe('htmlToMarkdown', () => {
  const md = (html: string): string => htmlToMarkdown(html);

  it('标题', () => {
    expect(md('<h1>一级</h1>')).toBe('# 一级');
    expect(md('<h3>三级</h3>')).toBe('### 三级');
  });

  it('段落与行内样式', () => {
    expect(md('<p>有 <strong>粗</strong> 和 <em>斜</em></p>')).toBe('有 **粗** 和 *斜*');
    expect(md('<p><del>删</del> <code>码</code></p>')).toBe('~~删~~ `码`');
  });

  it('链接与图片', () => {
    expect(md('<p><a href="https://a.com">文字</a></p>')).toBe('[文字](https://a.com)');
    expect(md('<p><img src="a.png" alt="图"></p>')).toBe('![图](a.png)');
  });

  it('无序与有序列表', () => {
    expect(md('<ul><li>甲</li><li>乙</li></ul>')).toBe('- 甲\n- 乙');
    expect(md('<ol><li>甲</li><li>乙</li></ol>')).toBe('1. 甲\n2. 乙');
  });

  it('嵌套列表缩进两格', () => {
    const result = md('<ul><li>一级<ul><li>二级</li></ul></li></ul>');
    expect(result).toContain('- 一级');
    expect(result).toContain('  - 二级');
  });

  it('任务列表', () => {
    const result = md(
      '<ul><li><input type="checkbox" checked> 完成</li><li><input type="checkbox"> 未完成</li></ul>',
    );
    expect(result).toContain('- [x] 完成');
    expect(result).toContain('- [ ] 未完成');
  });

  it('代码块保留语言与缩进', () => {
    const result = md('<pre><code class="language-js">const a = 1;\n  const b = 2;</code></pre>');
    expect(result).toContain('```js');
    expect(result).toContain('  const b = 2;');
  });

  it('代码块内容含 ``` 时用更长的围栏', () => {
    const result = md('<pre><code>```js\nx\n```</code></pre>');
    expect(result).toContain('````');
  });

  it('表格', () => {
    const result = md(
      '<table><tr><th>甲</th><th>乙</th></tr><tr><td>1</td><td>2</td></tr></table>',
    );
    expect(result).toContain('| 甲 | 乙 |');
    expect(result).toContain('| --- | --- |');
    expect(result).toContain('| 1 | 2 |');
  });

  it('表格单元格里的 | 被转义', () => {
    const result = md('<table><tr><th>a|b</th></tr></table>');
    expect(result).toContain('a\\|b');
  });

  it('引用块逐行加 >', () => {
    const result = md('<blockquote><p>第一行</p><p>第二行</p></blockquote>');
    expect(result).toContain('> 第一行');
    expect(result).toContain('> 第二行');
  });

  it('hr 转 ---', () => {
    expect(md('<p>a</p><hr><p>b</p>')).toContain('---');
  });

  it('未知标签保留内容', () => {
    expect(md('<custom-tag>内容</custom-tag>')).toBe('内容');
  });

  it('连续空白折叠成一个空格', () => {
    expect(md('<p>a     b\n\n  c</p>')).toBe('a b c');
  });

  it('空输入返回空串', () => {
    expect(md('')).toBe('');
    expect(md('<div></div>')).toBe('');
  });
});

describe('htmlTitle', () => {
  it('取 title', () => {
    expect(htmlTitle('<html><head><title>我的网页</title></head></html>')).toBe('我的网页');
  });

  it('没有 title 返回空串', () => {
    expect(htmlTitle('<html></html>')).toBe('');
  });
});

describe('rewriteLocalImages', () => {
  const available = new Set(['a.png', 'b.jpg']);

  it('把路径改成文件名（资源已复制到附件目录）', () => {
    const result = rewriteLocalImages('![图](/tmp/x_files/a.png)', available);
    expect(result.content).toBe('![图](a.png)');
    expect(result.rewritten).toBe(1);
  });

  it('不在可用集合里的保持原样', () => {
    const result = rewriteLocalImages('![图](/tmp/x_files/c.png)', available);
    expect(result.content).toBe('![图](/tmp/x_files/c.png)');
    expect(result.rewritten).toBe(0);
  });

  it('远程图片不动', () => {
    const result = rewriteLocalImages('![图](https://a.com/a.png)', available);
    expect(result.content).toContain('https://a.com/a.png');
    expect(result.rewritten).toBe(0);
  });
});

describe('convertHtml', () => {
  it('转换并改写图片', () => {
    const html =
      '<html><head><title>网页</title></head><body><h1>标题</h1><img src="x_files/p.png"></body></html>';
    const result = convertHtml(html, new Set(['p.png']));
    expect(result.title).toBe('网页');
    expect(result.markdown).toContain('# 标题');
    expect(result.markdown).toContain('![');
    expect(result.markdown).toContain('(p.png)');
    expect(result.rewrittenImages).toBe(1);
  });
});
