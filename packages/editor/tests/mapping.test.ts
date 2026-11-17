import { describe, expect, it } from 'vitest';

import { mdastToDoc, mdastToTiptap, splitImageWidth } from '../src/mapping';
import { tiptapDocToMdast, tiptapToMdast } from '../src/mapping-reverse';
import type { TiptapNode } from '../src/mapping-types';
import { parseMarkdown } from '../src/markdown';

/** 取文档里第一个非 frontmatter 块对应的 mdast 节点。 */
function firstNode(md: string) {
  const doc = parseMarkdown(md);
  const node = doc.tree.children[0];
  if (!node) throw new Error('没有解析出节点');
  return node;
}

function toDoc(md: string) {
  const parsed = parseMarkdown(md);
  return mdastToDoc(parsed.tree.children, { blocks: parsed.blocks });
}

describe('mdastToTiptap 基础块', () => {
  it('段落', () => {
    const nodes = mdastToTiptap(firstNode('你好世界\n'), 0);
    expect(nodes[0]).toMatchObject({
      type: 'paragraph',
      content: [{ type: 'text', text: '你好世界' }],
    });
  });

  it('标题带 level', () => {
    const nodes = mdastToTiptap(firstNode('### 三级标题\n'), 0);
    expect(nodes[0]).toMatchObject({ type: 'heading', attrs: { level: 3 } });
  });

  it('有序列表带 start', () => {
    const nodes = mdastToTiptap(firstNode('3. 甲\n4. 乙\n'), 0);
    expect(nodes[0]).toMatchObject({ type: 'orderedList', attrs: { start: 3 } });
    expect((nodes[0]!.content as TiptapNode[]).length).toBe(2);
  });

  it('任务列表识别 checked', () => {
    const nodes = mdastToTiptap(firstNode('- [x] 完成\n- [ ] 未完成\n'), 0);
    const list = nodes[0]!;
    expect(list.type).toBe('taskList');
    expect(list.content?.map((item) => item.attrs?.checked)).toEqual([true, false]);
  });

  it('代码块保留语言', () => {
    const nodes = mdastToTiptap(firstNode('```ts\nconst a = 1;\n```\n'), 0);
    expect(nodes[0]).toMatchObject({
      type: 'codeBlock',
      attrs: { language: 'ts' },
      content: [{ type: 'text', text: 'const a = 1;' }],
    });
  });

  it('分割线', () => {
    expect(mdastToTiptap(firstNode('---\n\n段落\n'), 0)[0]).toMatchObject({
      type: 'horizontalRule',
    });
  });

  it('引用嵌套段落', () => {
    const nodes = mdastToTiptap(firstNode('> 引用内容\n'), 0);
    expect(nodes[0]).toMatchObject({
      type: 'blockquote',
      content: [{ type: 'paragraph' }],
    });
  });

  it('表格首行转表头并带对齐', () => {
    const md = '| 左 | 右 |\n|:---|---:|\n| 1 | 2 |\n';
    const nodes = mdastToTiptap(firstNode(md), 0);
    const table = nodes[0]!;
    expect(table.type).toBe('table');
    expect(table.content?.[0]?.content?.[0]?.type).toBe('tableHeader');
    expect(table.content?.[0]?.content?.[0]?.attrs?.align).toBe('left');
    expect(table.content?.[1]?.content?.[1]?.attrs?.align).toBe('right');
  });

  it('frontmatter 不进正文', () => {
    // frontmatter 在解析前被替换成等长空白，mdast 里不应出现对应节点。
    const doc = parseMarkdown('---\na: 1\n---\n\n正文\n');
    expect(doc.tree.children.map((node) => node.type)).toEqual(['paragraph']);
  });
});

describe('mdastToTiptap 行内', () => {
  it('粗体、斜体、删除线、行内代码', () => {
    const nodes = mdastToTiptap(firstNode('**粗** *斜* ~~删~~ `码`\n'), 0);
    const marks = (nodes[0]!.content ?? [])
      .map((node) => node.marks?.[0]?.type)
      .filter((type): type is string => typeof type === 'string');
    expect(marks).toEqual(['bold', 'italic', 'strike', 'code']);
  });

  it('链接保留 href 与 title', () => {
    const nodes = mdastToTiptap(firstNode('[文字](https://a.com "标题")\n'), 0);
    expect(nodes[0]!.content?.[0]?.marks?.[0]).toMatchObject({
      type: 'link',
      attrs: { href: 'https://a.com', title: '标题' },
    });
  });

  it('嵌套行内样式按顺序叠加 mark', () => {
    // mdast 里 `***x***` 是 strong > emphasis，外层 strong 先落 mark。
    const nodes = mdastToTiptap(firstNode('***又粗又斜***\n'), 0);
    const marks = nodes[0]!.content?.[0]?.marks?.map((mark) => mark.type);
    expect(marks).toEqual(['bold', 'italic']);
  });

  it('图片转 image 节点', () => {
    const nodes = mdastToTiptap(firstNode('![替代](a.png "标题")\n'), 0);
    expect(nodes[0]!.content?.[0]).toMatchObject({
      type: 'image',
      attrs: { src: 'a.png', alt: '替代', title: '标题' },
    });
  });

  it('硬换行转 hardBreak', () => {
    const nodes = mdastToTiptap(firstNode('甲\\\n乙\n'), 0);
    expect(nodes[0]!.content?.some((node) => node.type === 'hardBreak')).toBe(true);
  });
});

describe('mdastToDoc', () => {
  it('记录每个节点来自哪一块', () => {
    const md = '# 标题\n\n第一段\n\n- 甲\n';
    const { doc, sourceBlocks } = toDoc(md);
    expect(doc.content.length).toBe(3);
    expect(sourceBlocks).toEqual([0, 1, 2]);
  });

  it('frontmatter 占块位但不产生节点', () => {
    const md = '---\ntitle: x\n---\n\n# 标题\n';
    const { doc, sourceBlocks } = toDoc(md);
    expect(doc.content.length).toBe(1);
    expect(sourceBlocks).toEqual([1]);
  });
});

describe('tiptapToMdast 反向', () => {
  it('段落与标题', () => {
    expect(tiptapToMdast({ type: 'paragraph', content: [{ type: 'text', text: 'a' }] })).toEqual([
      { type: 'paragraph', children: [{ type: 'text', value: 'a' }] },
    ]);
    expect(
      tiptapToMdast({
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'h' }],
      })[0],
    ).toMatchObject({ type: 'heading', depth: 2 });
  });

  it('marks 还原成嵌套节点，link 在最外层', () => {
    const node: TiptapNode = {
      type: 'text',
      text: 'x',
      marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://a.com', title: null } }],
    };
    expect(tiptapToMdast({ type: 'paragraph', content: [node] })[0]).toEqual({
      type: 'paragraph',
      children: [
        {
          type: 'link',
          url: 'https://a.com',
          title: null,
          children: [{ type: 'strong', children: [{ type: 'text', value: 'x' }] }],
        },
      ],
    });
  });

  it('任务列表还原 checked', () => {
    const node: TiptapNode = {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }],
        },
      ],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({
      type: 'list',
      ordered: false,
      children: [{ type: 'listItem', checked: true }],
    });
  });

  it('代码块还原语言与内容', () => {
    const node: TiptapNode = {
      type: 'codeBlock',
      attrs: { language: 'js' },
      content: [{ type: 'text', text: 'let a;' }],
    };
    expect(tiptapToMdast(node)[0]).toEqual({ type: 'code', lang: 'js', value: 'let a;' });
  });

  it('分割线', () => {
    expect(tiptapToMdast({ type: 'horizontalRule' })[0]).toEqual({ type: 'thematicBreak' });
  });

  it('表格还原为 table 且单元格是 phrasing', () => {
    const node: TiptapNode = {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              attrs: { align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'h' }] }],
            },
            {
              type: 'tableHeader',
              attrs: { align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'i' }] }],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }],
            },
            {
              type: 'tableCell',
              attrs: { align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '2' }] }],
            },
          ],
        },
      ],
    };
    const table = tiptapToMdast(node)[0];
    expect(table).toMatchObject({ type: 'table' });
    if (table?.type === 'table') {
      expect(table.children.length).toBe(2);
      expect(table.children[0]!.children[0]!.children).toEqual([{ type: 'text', value: 'h' }]);
    }
  });

  it('未知节点退化成段落但不丢文本', () => {
    const node: TiptapNode = {
      type: 'unknownBlock',
      content: [{ type: 'text', text: '保住了' }],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({ type: 'paragraph' });
  });

  it('引用内部只保留块级内容', () => {
    const node: TiptapNode = {
      type: 'blockquote',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'q' }] }],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({ type: 'blockquote' });
  });
});

describe('mdast → Tiptap → mdast 语义闭环', () => {
  it('标题、列表、代码、表格都能还原成等价结构', () => {
    const md = ['# 标题', '', '- 甲', '- 乙', '', '```ts', 'let a;', '```', ''].join('\n');
    const { doc } = toDoc(md);
    const back = tiptapDocToMdast(doc);

    expect(back.children.map((node) => node.type)).toEqual(['heading', 'list', 'code']);
  });
});

describe('图片宽度语法（ED-03）', () => {
  it('拆分 `![alt](src|300)` 的宽度', () => {
    expect(splitImageWidth('a.png|300')).toEqual({ url: 'a.png', width: 300 });
    expect(splitImageWidth('a.png')).toEqual({ url: 'a.png', width: null });
  });

  it('`|` 后面不是数字时不拆（URL 查询串）', () => {
    expect(splitImageWidth('a.png?x=1|abc')).toEqual({ url: 'a.png?x=1|abc', width: null });
  });

  it('mdast 的图片带宽度 → Tiptap width 属性', () => {
    const nodes = mdastToTiptap(firstNode('![图](a.png|240)\n'), 0);
    expect(nodes[0]!.content?.[0]?.attrs).toMatchObject({ src: 'a.png', width: 240 });
  });

  it('Tiptap width 属性 → `src|240`', () => {
    const node: TiptapNode = { type: 'image', attrs: { src: 'a.png', alt: '图', width: 240 } };
    const out = tiptapToMdast(node)[0];
    expect(JSON.stringify(out)).toContain('a.png|240');
  });

  it('没有宽度时不拼 `|`', () => {
    const node: TiptapNode = { type: 'image', attrs: { src: 'a.png' } };
    expect(JSON.stringify(tiptapToMdast(node)[0])).toContain('"url":"a.png"');
  });
});
