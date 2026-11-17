/**
 * `.tnote` → Markdown 转换（IMP-03）。
 *
 * 这是本卡的核心：旧版每一类节点在新 Markdown 里对应什么写法。
 * 逐类断言而不是「跑一遍看结果对不对」—— 迁移是一次性的，
 * 用户没有第二次机会发现问题。
 */

import { describe, expect, it } from 'vitest';

import { parseTnote, TnoteParseError } from '../src/tnote/parse';
import { renderTnote, wrapFence } from '../src/tnote/blocks';
import type { TnoteNode } from '../src/tnote/types';

/** 把一串块包成文档并渲染。 */
function render(...content: TnoteNode[]): string {
  return renderTnote({ type: 'doc', content }).markdown;
}

/** 造一个段落。 */
function para(...content: TnoteNode[]): TnoteNode {
  return { type: 'paragraph', content };
}

/** 造一段文字。 */
function text(value: string, marks?: TnoteNode['marks']): TnoteNode {
  return marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
}

describe('块级节点', () => {
  it('段落、标题 1–6 级', () => {
    expect(render(para(text('正文')))).toBe('正文\n');
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const out = render({ type: 'heading', attrs: { level }, content: [text('标题')] });
      expect(out).toBe(`${'#'.repeat(level)} 标题\n`);
    }
  });

  it('空段落不产出空行（旧文档里大量空 paragraph）', () => {
    expect(render(para(text('甲')), para(), para(), para(text('乙')))).toBe('甲\n\n乙\n');
  });

  it('引用块逐行加 >', () => {
    const out = render({
      type: 'blockquote',
      content: [para(text('第一段')), para(text('第二段'))],
    });
    expect(out).toBe('> 第一段\n>\n> 第二段\n');
  });

  it('无序列表与嵌套列表按 2 空格缩进', () => {
    const out = render({
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [para(text('甲'))] },
        {
          type: 'listItem',
          content: [
            para(text('乙')),
            { type: 'bulletList', content: [{ type: 'listItem', content: [para(text('乙一'))] }] },
          ],
        },
      ],
    });
    expect(out).toBe('- 甲\n- 乙\n  - 乙一\n');
  });

  it('有序列表从 attrs.start 起算', () => {
    const out = render({
      type: 'orderedList',
      attrs: { start: 3 },
      content: [
        { type: 'listItem', content: [para(text('丙'))] },
        { type: 'listItem', content: [para(text('丁'))] },
      ],
    });
    expect(out).toBe('3. 丙\n4. 丁\n');
  });

  it('任务列表用 - [ ] / - [x]', () => {
    const out = render({
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: false }, content: [para(text('未做'))] },
        { type: 'taskItem', attrs: { checked: true }, content: [para(text('已做'))] },
      ],
    });
    expect(out).toBe('- [ ] 未做\n- [x] 已做\n');
  });

  it('代码块保留语言；内容里有 ``` 时自动加长围栏', () => {
    const plain = render({
      type: 'codeBlock',
      attrs: { language: 'ts' },
      content: [{ type: 'text', text: 'const a = 1;' }],
    });
    expect(plain).toBe('```ts\nconst a = 1;\n```\n');

    const nested = render({
      type: 'codeBlock',
      attrs: { language: '' },
      content: [{ type: 'text', text: '```\n内部围栏\n```' }],
    });
    expect(nested.startsWith('````\n')).toBe(true);
    expect(nested.includes('内部围栏')).toBe(true);
  });

  it('分割线', () => {
    expect(render({ type: 'horizontalRule' })).toBe('---\n');
  });

  it('块级公式渲成 $$ … $$', () => {
    expect(render({ type: 'blockMath', attrs: { latex: 'a^2+b^2=c^2' } })).toBe(
      '$$\na^2+b^2=c^2\n$$\n',
    );
  });

  it('表格首行为表头，缺失单元格补空列', () => {
    const cell = (value: string): TnoteNode => ({
      type: 'tableCell',
      content: [para(text(value))],
    });
    const out = render({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('名称'), cell('价格')] },
        { type: 'tableRow', content: [cell('苹果')] },
      ],
    });
    expect(out).toBe('| 名称 | 价格 |\n| --- | --- |\n| 苹果 |  |\n');
  });

  it('单元格里的竖线被转义，避免多拆一列', () => {
    const out = render({
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableCell', content: [para(text('a|b'))] }] },
      ],
    });
    expect(out).toContain('a\\|b');
  });

  it('折叠块转成 callout（新编辑器不解析 <details> HTML）', () => {
    const out = render({
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [text('点我展开')] },
        { type: 'detailsContent', content: [para(text('隐藏的正文'))] },
      ],
    });
    expect(out).toBe('> [!note]- 点我展开\n> 隐藏的正文\n');
  });

  it('旧版最外层包裹节点被摊平', () => {
    const out = render({ type: 'draggableItem', content: [para(text('被包住的段落'))] });
    expect(out).toBe('被包住的段落\n');
  });

  it('未知块节点摊平内容并保住文字', () => {
    const out = render({ type: 'someProNode', content: [para(text('不要丢我'))] });
    expect(out).toBe('不要丢我\n');
  });

  it('空文档返回空字符串（调用方据此跳过）', () => {
    expect(renderTnote({ type: 'doc', content: [] }).markdown).toBe('');
    expect(render(para())).toBe('');
  });
});

describe('行内节点', () => {
  it('粗体、斜体、删除线、高亮按固定顺序包裹', () => {
    expect(render(para(text('粗', [{ type: 'bold' }])))).toBe('**粗**\n');
    expect(render(para(text('斜', [{ type: 'italic' }])))).toBe('*斜*\n');
    expect(render(para(text('删', [{ type: 'strike' }])))).toBe('~~删~~\n');
    expect(render(para(text('亮', [{ type: 'highlight' }])))).toBe('==亮==\n');
    // 同时有斜体与粗体：粗在外。
    expect(render(para(text('都', [{ type: 'italic' }, { type: 'bold' }])))).toBe('***都***\n');
  });

  it('行内代码不转义内部字符', () => {
    expect(render(para(text('a_b*c', [{ type: 'code' }])))).toBe('`a_b*c`\n');
  });

  it('首尾空格移到标记外面（否则 CommonMark 不认闭合定界符）', () => {
    // 旧文档里 `{"text":"本周完成 ","marks":[{"type":"bold"}]}` 非常常见：
    // 若渲染成 `**本周完成 **`，右侧定界符前是空格，整串退化成字面量。
    //
    // 段落整体会 `trim()`，所以边界处的空格本来就不落盘；
    // 真正会坏事的是「空格在段落中间」的情形，也就是下面这两条。
    expect(render(para(text('本周完成 ', [{ type: 'bold' }]), text('迁移脚本。')))).toBe(
      '**本周完成** 迁移脚本。\n',
    );
    expect(render(para(text('前缀 '), text(' 中间 ', [{ type: 'strike' }]), text(' 后缀')))).toBe(
      '前缀  ~~中间~~  后缀\n',
    );
  });

  it('纯空白的带标记文本不产生空标记', () => {
    // 裁掉空白后没有内容：输出空白本身，而不是 `****` 字面量。
    expect(render(para(text('甲'), text(' ', [{ type: 'bold' }]), text('乙')))).toBe('甲 乙\n');
  });

  it('带尾空格的粗体后接普通文本，拼起来仍是合法强调', () => {
    const out = render(para(text('本周完成 ', [{ type: 'bold' }]), text('迁移脚本。')));
    expect(out).toBe('**本周完成** 迁移脚本。\n');
  });

  it('行内代码里有反引号时加长围栏并补空格', () => {
    expect(render(para(text('a`b', [{ type: 'code' }])))).toBe('``a`b``\n');
    expect(render(para(text(' x ', [{ type: 'code' }])))).toBe('`  x  `\n');
  });

  it('正文里的 Markdown 特殊字符被转义', () => {
    expect(render(para(text('2*3=6 与 a_b')))).toBe('2\\*3=6 与 a\\_b\n');
  });

  it('行内链接与自动链接', () => {
    const out = render(para(text('官网', [{ type: 'link', attrs: { href: 'https://a.com' } }])));
    expect(out).toBe('[官网](https://a.com)\n');

    // href 里有空格时用尖括号包住，否则 Markdown 会截断。
    const spaced = render(
      para(text('文档', [{ type: 'link', attrs: { href: 'https://a.com/a b' } }])),
    );
    expect(spaced).toBe('[文档](<https://a.com/a b>)\n');
  });

  it('上下标用内联 HTML（Markdown 无等价语法）', () => {
    expect(render(para(text('2', [{ type: 'superscript' }])))).toBe('<sup>2</sup>\n');
    expect(render(para(text('n', [{ type: 'subscript' }])))).toBe('<sub>n</sub>\n');
  });

  it('硬换行变成真换行', () => {
    expect(render(para(text('上'), { type: 'hardBreak' }, text('下')))).toBe('上\n下\n');
  });

  it('行内公式', () => {
    expect(render(para(text('看 '), { type: 'inlineMath', attrs: { latex: 'x_1' } }))).toBe(
      '看 $x_1$\n',
    );
  });

  it('emoji 节点还原成短码', () => {
    expect(render(para({ type: 'emoji', attrs: { name: 'smile' } }))).toBe(':smile:\n');
  });

  it('附件卡片：file:// 路径只留文字，http 的生成链接', () => {
    expect(
      render(
        para({
          type: 'applicationFileComponent',
          attrs: { url: 'file:///a/b.pdf', name: '报告.pdf' },
        }),
      ),
    ).toBe('📎 报告.pdf\n');

    expect(
      render(
        para({
          type: 'applicationFileComponent',
          attrs: { url: 'https://a.com/b.pdf', name: '报告.pdf', size: '12KB' },
        }),
      ),
    ).toBe('[报告.pdf](https://a.com/b.pdf)（12KB）\n');
  });

  it('未知行内节点保住嵌套文本', () => {
    const out = render(para({ type: 'mystery', content: [text('别丢')] }));
    expect(out).toBe('别丢\n');
  });

  it('旧版 AI 建议占位节点取 attrs.text', () => {
    expect(render(para({ type: 'AISuggestionInline', attrs: { text: '建议内容' } }))).toBe(
      '建议内容\n',
    );
  });
});

describe('图片', () => {
  it('收集图片引用并累加序号', () => {
    const result = renderTnote({
      type: 'doc',
      content: [
        para({ type: 'image', attrs: { src: 'a.png', alt: '甲' } }),
        para({ type: 'image', attrs: { src: 'b.png', alt: '' } }),
      ],
    });

    expect(result.assets).toHaveLength(2);
    expect(result.assets[0]).toEqual({ index: 0, src: 'a.png', alt: '甲' });
    expect(result.assets[1]!.index).toBe(1);
    expect(result.markdown).toBe('![甲](a.png)\n\n![](b.png)\n');
  });

  it('imageSrc 改写生效，返回 null 时保留原值', () => {
    const result = renderTnote(
      { type: 'doc', content: [para({ type: 'image', attrs: { src: 'https://x/a.png' } })] },
      { imageSrc: (ref) => (ref.index === 0 ? '附件/本地.png' : null) },
    );
    expect(result.markdown).toBe('![](附件/本地.png)\n');
  });

  it('百分比宽度不写进语法（新编辑器只接受像素）', () => {
    const out = render(para({ type: 'image', attrs: { src: 'a.png', width: '80%' } }));
    expect(out).toBe('![](a.png)\n');

    const pixels = render(para({ type: 'image', attrs: { src: 'a.png', width: 300 } }));
    expect(pixels).toBe('![](a.png|300)\n');
  });

  it('路径里有空格时用尖括号', () => {
    expect(render(para({ type: 'image', attrs: { src: 'a b.png', alt: '' } }))).toBe(
      '![](<a b.png>)\n',
    );
  });
});

describe('解析外壳', () => {
  it('接受裸 doc、{data}、{doc}、以及顶层数组', () => {
    const body = { type: 'doc', content: [para(text('正文'))] };
    const raw = JSON.stringify(body);

    expect(render(parseTnote(raw).doc)).toBe('正文\n');
    expect(render(parseTnote(JSON.stringify({ data: body })).doc)).toBe('正文\n');
    expect(render(parseTnote(JSON.stringify({ doc: body })).doc)).toBe('正文\n');
    expect(render(parseTnote(JSON.stringify([para(text('正文'))])).doc)).toBe('正文\n');
  });

  it('BOM 与 CRLF 不影响解析', () => {
    const raw = '\uFEFF' + JSON.stringify({ type: 'doc', content: [para(text('正文'))] });
    expect(render(parseTnote(raw).doc)).toBe('正文\n');
  });

  it('空文件与非 JSON 给出可读原因', () => {
    expect(() => parseTnote('')).toThrow(TnoteParseError);
    expect(() => parseTnote('   ')).toThrow(/空的/);
    expect(() => parseTnote('not json')).toThrow(/不是合法的 JSON/);
    expect(() => parseTnote('{"a":1}')).toThrow(/不是旧版笔记格式/);
  });

  it('空内容块给警告而不是异常', () => {
    const result = parseTnote(JSON.stringify({ type: 'doc', content: [] }));
    expect(result.warnings.some((w) => w.includes('没有任何内容块'))).toBe(true);
  });

  it('内容块里的非对象项被忽略并警告', () => {
    const result = parseTnote(
      JSON.stringify({ type: 'doc', content: [para(text('甲')), null, 42] }),
    );
    expect(result.doc.content).toHaveLength(1);
    expect(result.warnings.some((w) => w.includes('不是对象'))).toBe(true);
  });
});

describe('wrapFence', () => {
  it('无围栏冲突时用三反引号', () => {
    expect(wrapFence('abc', 'js')).toBe('```js\nabc\n```');
  });

  it('内容本身以 ``` 开头时加长', () => {
    expect(wrapFence('```\nx\n```', '')).toBe('````\n```\nx\n```\n````');
  });
});
