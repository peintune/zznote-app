/**
 * 映射层边界与降级路径。
 *
 * `mapping.ts` 里有大量 `?? 默认值` 与类型守卫分支（缺 attrs、未知节点、
 * 空内容、非法标题级别等），这些在真实编辑器里都会出现，必须覆盖。
 */

import { describe, expect, it } from 'vitest';

import { mdastToDoc, mdastToTiptap } from '../src/mapping';
import { tiptapDocToMdast, tiptapToMdast } from '../src/mapping-reverse';
import type { TiptapNode } from '../src/mapping-types';
import { nodeFromTiptap } from '../src/mapping-node';
import { parseMarkdown } from '../src/markdown';

function firstNode(md: string) {
  const node = parseMarkdown(md).tree.children[0];
  if (!node) throw new Error('没有节点');
  return node;
}

describe('标题级别边界', () => {
  it('非法级别回落到 1', () => {
    expect(tiptapToMdast({ type: 'heading', attrs: { level: 99 }, content: [] })[0]).toMatchObject({
      depth: 1,
    });
    expect(tiptapToMdast({ type: 'heading', attrs: { level: 0 }, content: [] })[0]).toMatchObject({
      depth: 1,
    });
    expect(tiptapToMdast({ type: 'heading', attrs: { level: 3 }, content: [] })[0]).toMatchObject({
      depth: 3,
    });
  });

  it('完全没有 attrs 时按 1 级', () => {
    expect(tiptapToMdast({ type: 'heading' })[0]).toMatchObject({ type: 'heading', depth: 1 });
  });
});

describe('代码块边界', () => {
  it('缺少 language 时为 null', () => {
    expect(tiptapToMdast({ type: 'codeBlock', content: [{ type: 'text', text: 'x' }] })[0]).toEqual(
      {
        type: 'code',
        lang: null,
        value: 'x',
      },
    );
  });

  it('language 非字符串时为 null', () => {
    expect(
      tiptapToMdast({ type: 'codeBlock', attrs: { language: 123 }, content: [] })[0],
    ).toMatchObject({ lang: null });
  });

  it('空 language 字符串时为 null', () => {
    expect(
      tiptapToMdast({ type: 'codeBlock', attrs: { language: '' }, content: [] })[0],
    ).toMatchObject({ lang: null });
  });

  it('无内容时 value 为空串', () => {
    expect(tiptapToMdast({ type: 'codeBlock' })[0]).toMatchObject({ value: '' });
  });
});

describe('列表边界', () => {
  it('空列表项补一个空段落', () => {
    const node: TiptapNode = { type: 'bulletList', content: [{ type: 'listItem' }] };
    const list = tiptapToMdast(node)[0];
    expect(list).toMatchObject({ type: 'list' });
    if (list?.type === 'list') {
      expect(list.children[0]!.children).toEqual([{ type: 'paragraph', children: [] }]);
    }
  });

  it('有序列表 start 为 1 时不写 start', () => {
    const node: TiptapNode = {
      type: 'orderedList',
      attrs: { start: 1 },
      content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
    };
    expect(tiptapToMdast(node)[0]).not.toHaveProperty('start');
  });

  it('有序列表 start 非 1 时保留', () => {
    const node: TiptapNode = {
      type: 'orderedList',
      attrs: { start: 4 },
      content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({ start: 4 });
  });

  it('任务列表缺 checked 时按 false', () => {
    const node: TiptapNode = { type: 'taskList', content: [{ type: 'taskItem' }] };
    const list = tiptapToMdast(node)[0];
    if (list?.type === 'list') {
      expect(list.children[0]!.checked).toBe(false);
    }
  });

  it('mdast 空列表项也能转成 Tiptap', () => {
    // 构造一个没有 children 的 listItem。
    const nodes = mdastToTiptap(
      { type: 'list', ordered: false, children: [{ type: 'listItem', children: [] }] },
      0,
    );
    expect(nodes[0]).toMatchObject({ type: 'bulletList' });
  });
});

describe('表格边界', () => {
  it('无 align 信息时单元格 align 为 null', () => {
    const nodes = mdastToTiptap(firstNode('| a |\n|---|\n| 1 |\n'), 0);
    expect(nodes[0]!.content?.[0]?.content?.[0]?.attrs?.align).toBeNull();
  });

  it('空表格行不报错', () => {
    const node: TiptapNode = { type: 'table', content: [] };
    expect(tiptapToMdast(node)[0]).toMatchObject({ type: 'table' });
  });

  it('单元格里没有段落时补空', () => {
    const node: TiptapNode = {
      type: 'table',
      content: [{ type: 'tableRow', content: [{ type: 'tableCell' }] }],
    };
    const table = tiptapToMdast(node)[0];
    if (table?.type === 'table') {
      expect(table.children[0]!.children[0]!.children).toEqual([]);
    }
  });

  it('align 值非法时归一为 null', () => {
    const node: TiptapNode = {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [{ type: 'tableCell', attrs: { align: 'middle' }, content: [] }],
        },
      ],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({ align: [null] });
  });
});

describe('行内边界', () => {
  it('未知行内节点递归取文本', () => {
    const node: TiptapNode = {
      type: 'paragraph',
      content: [{ type: 'unknownMark' as 'text', content: [{ type: 'text', text: '内层' }] }],
    };
    const out = tiptapToMdast(node)[0];
    expect(JSON.stringify(out)).toContain('内层');
  });

  it('未知行内节点无内容时给空文本', () => {
    const node: TiptapNode = {
      type: 'paragraph',
      content: [{ type: 'unknownMark' as 'text' }],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({ type: 'paragraph' });
  });

  it('图片 alt 非字符串时为 null', () => {
    const node: TiptapNode = { type: 'image', attrs: { src: 'a.png', alt: 5 } };
    expect(tiptapToMdast(node)[0]).toMatchObject({
      type: 'paragraph',
      children: [{ type: 'image', alt: null }],
    });
  });

  it('图片 title 非字符串时为 null', () => {
    const node: TiptapNode = { type: 'image', attrs: { src: 'a.png', title: 7 } };
    const out = tiptapToMdast(node)[0];
    expect(JSON.stringify(out)).toContain('"title":null');
  });

  it('图片缺 src 时用空串', () => {
    const node: TiptapNode = { type: 'image', attrs: {} };
    expect(JSON.stringify(tiptapToMdast(node)[0])).toContain('"url":""');
  });

  it('链接 title 非字符串时为 null', () => {
    const node: TiptapNode = {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'x',
          marks: [{ type: 'link', attrs: { href: 'https://a.com', title: 9 } }],
        },
      ],
    };
    expect(tiptapToMdast(node)[0]).toMatchObject({
      children: [{ type: 'link', title: null }],
    });
  });

  it('链接缺 href 时用空串', () => {
    const node: TiptapNode = {
      type: 'paragraph',
      content: [{ type: 'text', text: 'x', marks: [{ type: 'link' }] }],
    };
    expect(JSON.stringify(tiptapToMdast(node)[0])).toContain('"url":""');
  });

  it('同一 mark 重复时不叠加', () => {
    const nodes = mdastToTiptap(firstNode('**a**\n'), 0);
    const marks = nodes[0]!.content?.[0]?.marks ?? [];
    expect(marks.length).toBe(1);
  });

  it('脚注引用映射成节点而不是文本', () => {
    const nodes = mdastToTiptap(firstNode('文字[^1]\n\n[^1]: 注释\n'), 0);
    const flat = JSON.stringify(nodes);
    expect(flat).toContain('footnoteRef');
    expect(flat).not.toContain('[^1]');
  });

  it('裸 HTML 按文本保留', () => {
    const nodes = mdastToTiptap(firstNode('<div>裸标签</div>\n'), 0);
    expect(JSON.stringify(nodes)).toContain('裸标签');
  });

  it('定义节点不产生内容', () => {
    const nodes = mdastToTiptap(firstNode('[ref]: https://a.com\n'), 0);
    expect(nodes).toEqual([]);
  });
});

describe('mdastToDoc 与 nodeFromTiptap', () => {
  it('缺少 blocks 信息时用位置兜底', () => {
    const parsed = parseMarkdown('# A\n\nB\n');
    const { sourceBlocks } = mdastToDoc(parsed.tree.children, { blocks: [] });
    // 没有块信息时仍应产出节点，来源标记为位置序号。
    expect(sourceBlocks).toEqual([0, 1]);
  });

  it('nodeFromTiptap 与 tiptapToMdast 等价', () => {
    const node: TiptapNode = { type: 'paragraph', content: [{ type: 'text', text: 'x' }] };
    expect(nodeFromTiptap(node)).toEqual(tiptapToMdast(node));
  });

  it('document 与 blockquote 组合能往返', () => {
    const doc: TiptapNode = {
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'q' }] }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'p' }] },
      ],
    };
    const root = tiptapDocToMdast({ type: 'doc', content: doc.content ?? [] });
    expect(root.children.map((child) => child.type)).toEqual(['blockquote', 'paragraph']);
  });
});
