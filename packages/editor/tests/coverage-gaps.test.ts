/**
 * 覆盖率补强：真实可达但此前未触达的分支。
 *
 * 三条都是实际路径，不是为了凑数：
 * - 顶层裸 HTML 行内节点、行内 HTML（ED-02 源码模式会走到）；
 * - 单元格里直接放行内节点（表格内粘贴文本）；
 * - 删除越界块、markSaved 无参、mixEditMap、getSourceBlocks。
 */

import { describe, expect, it } from 'vitest';

import { EditorSession } from '../src/session';
import { mdastToTiptap } from '../src/mapping';
import { tiptapToMdast } from '../src/mapping-reverse';
import type { TiptapNode } from '../src/mapping-types';
import { parseMarkdown, serializeDocument, toEditMap } from '../src/markdown';

function firstNode(md: string) {
  const node = parseMarkdown(md).tree.children[0];
  if (!node) throw new Error('没有节点');
  return node;
}

describe('HTML 与未知行内节点', () => {
  it('裸 HTML 段落按文本保留（不进编辑器时也不丢内容）', () => {
    const nodes = mdastToTiptap(firstNode('<div>块级标签</div>\n'), 0);
    expect(JSON.stringify(nodes)).toContain('块级标签');
  });

  it('行内 HTML 降级为文本', () => {
    const nodes = mdastToTiptap(firstNode('文字 <b>粗</b> 结束\n'), 0);
    const flat = JSON.stringify(nodes);
    expect(flat).toContain('粗');
  });

  it('脚注引用映射成 footnoteRef 节点，标签保持原文大小写', () => {
    // ED-07 前这里是「退化成文本 `[^a]`」，现在是真节点。
    const nodes = mdastToTiptap(firstNode('见脚注[^Ab]\n\n[^Ab]: 注\n'), 0);
    expect(JSON.stringify(nodes)).toContain('"type":"footnoteRef","attrs":{"label":"Ab"}');
  });
});

describe('表格单元格内的行内节点', () => {
  it('单元格直接含行内节点时不崩，且保留文本', () => {
    const node: TiptapNode = {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { align: 'left' },
              content: [{ type: 'text', text: '裸文本' }],
            },
          ],
        },
      ],
    };
    const table = tiptapToMdast(node)[0];
    expect(JSON.stringify(table)).toContain('裸文本');
  });
});

describe('serializeDocument 删除块', () => {
  it('删除中间块时不留多余空行', () => {
    const md = 'A\n\nB\n\nC\n';
    const doc = parseMarkdown(md);
    expect(serializeDocument(doc, { removed: [1] })).toBe('A\n\nC\n');
  });

  it('删除首块', () => {
    const md = 'A\n\nB\n';
    const doc = parseMarkdown(md);
    expect(serializeDocument(doc, { removed: [0] })).toBe('B\n');
  });

  it('删除末块时保留结尾换行', () => {
    const md = 'A\n\nB\n';
    const doc = parseMarkdown(md);
    expect(serializeDocument(doc, { removed: [1] })).toBe('A\n');
  });

  it('删除越界块序号时报错', () => {
    const doc = parseMarkdown('A\n');
    expect(() => serializeDocument(doc, { removed: [9] })).toThrow(/越界/);
  });
});

describe('EditorSession 其余公开方法', () => {
  it('getSourceBlocks 返回原文块表', () => {
    const session = new EditorSession('# A\n\nB\n');
    expect(session.getSourceBlocks().map((block) => block.type)).toEqual(['heading', 'paragraph']);
  });

  it('markSaved 无参时用当前内容作基线', () => {
    const session = new EditorSession('# A\n\nB\n');
    session.replaceNode(1, { type: 'paragraph', content: [{ type: 'text', text: 'C' }] });
    expect(session.isDirty()).toBe(true);

    session.markSaved();
    expect(session.isDirty()).toBe(false);
    // 基线已更新为 C，再保存仍是 C。
    expect(session.save()).toContain('C');
  });

  it('新增块会追加到文档末尾', () => {
    const session = new EditorSession('# A\n');
    const doc = session.getDoc();
    session.replaceDoc({
      type: 'doc',
      content: [...doc.content, { type: 'paragraph', content: [{ type: 'text', text: '新段' }] }],
    });
    expect(session.getState().changedIndices).toContain(-1);
    expect(session.save()).toContain('新段');
  });
});

describe('toEditMap', () => {
  it('把编辑数组转成 Map', () => {
    const map = toEditMap([
      { index: 0, markdown: 'a' },
      { index: 2, markdown: 'c' },
    ]);
    expect(map.get(0)).toBe('a');
    expect(map.get(2)).toBe('c');
    expect(map.size).toBe(2);
  });
});
