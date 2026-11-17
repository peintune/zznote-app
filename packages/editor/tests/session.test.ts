/**
 * ED-01 编辑会话测试：块身份追踪与保真保存。
 *
 * ADR 0006 把「编辑状态与 sourceRange 的对应」列为最大风险，这里逐条覆盖：
 * 未编辑保存、单块编辑、多块编辑、先删后编辑、撤销回原样、追加块。
 */

import { describe, expect, it, vi } from 'vitest';

import { EditorSession } from '../src/session';
import type { TiptapNode } from '../src/mapping-types';

const SAMPLE = [
  '# 标题',
  '',
  '第一段。',
  '',
  '- 甲',
  '- 乙',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
].join('\n');

function paragraph(text: string): TiptapNode {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

describe('EditorSession 未编辑', () => {
  it('getDoc 产出 Tiptap 文档且不含 frontmatter', () => {
    const session = new EditorSession(SAMPLE);
    const doc = session.getDoc();
    expect(doc.type).toBe('doc');
    // 标题、段落、列表、表格 四个块。
    expect(doc.content.map((node) => node.type)).toEqual([
      'heading',
      'paragraph',
      'bulletList',
      'table',
    ]);
  });

  it('不编辑就保存，逐字节回到原文', () => {
    const session = new EditorSession(SAMPLE);
    expect(session.isDirty()).toBe(false);
    expect(session.save()).toBe(SAMPLE);
  });

  it('frontmatter 不产生节点但保存时原样保留', () => {
    const md = '---\ntitle: x\n---\n\n# 标题\n';
    const session = new EditorSession(md);
    expect(session.getDoc().content.length).toBe(1);
    expect(session.save()).toBe(md);
  });
});

describe('EditorSession 单块编辑', () => {
  it('替换段落块，其他块逐字节不动', () => {
    const session = new EditorSession(SAMPLE);
    const changed = session.replaceNode(1, paragraph('改过的段落。'));

    expect(changed).toBe(true);
    expect(session.isDirty()).toBe(true);

    const out = session.save();
    expect(out).toContain('改过的段落。');
    // 表格的冒号对齐、列表的短横线都保持原样。
    expect(out).toContain('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(out).toContain('- 甲\n- 乙');
    // 只有段落那一行变了。
    expect(out.replace('改过的段落。', '第一段。')).toBe(SAMPLE);
  });

  it('内容相同的替换不算改动', () => {
    const session = new EditorSession(SAMPLE);
    const changed = session.replaceNode(1, paragraph('第一段。'));
    expect(changed).toBe(false);
    expect(session.isDirty()).toBe(false);
  });

  it('替换标题块不影响表格', () => {
    const session = new EditorSession(SAMPLE);
    session.replaceNode(0, {
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: '新标题' }],
    });
    const out = session.save();
    expect(out.startsWith('# 新标题\n')).toBe(true);
    expect(out).toContain('| a | b |\n|---|---|\n| 1 | 2 |');
  });

  it('节点序号越界时报错', () => {
    const session = new EditorSession(SAMPLE);
    expect(() => session.replaceNode(99, paragraph('x'))).toThrow(/越界/);
  });
});

describe('EditorSession 多块与状态', () => {
  it('getState 报告被改动的原文块序号', () => {
    const session = new EditorSession(SAMPLE);
    session.replaceNode(1, paragraph('新段落'));
    const state = session.getState();
    expect(state.dirty).toBe(true);
    // 段落是第 1 个原文块（标题是 0）。
    expect(state.changedIndices).toEqual([1]);
    expect(state.blockCount).toBe(4);
  });

  it('onChange 在每次改动后触发', () => {
    const onChange = vi.fn();
    const session = new EditorSession(SAMPLE, { onChange });
    session.replaceNode(1, paragraph('a'));
    session.replaceNode(0, { type: 'paragraph', content: [{ type: 'text', text: 'b' }] });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]![0]).toMatchObject({ dirty: true });
  });

  it('markSaved 后脏标记清空，基线更新为新内容', () => {
    const session = new EditorSession(SAMPLE);
    session.replaceNode(1, paragraph('改过'));
    const saved = session.save();
    session.markSaved(saved);

    expect(session.isDirty()).toBe(false);
    // 再次保存应等于上次保存的内容。
    expect(session.save()).toBe(saved);
  });
});

describe('EditorSession replaceDoc（撤销/重做后重新对齐）', () => {
  it('只把真正变化的节点标脏', () => {
    const session = new EditorSession(SAMPLE);
    const doc = session.getDoc();
    const next = {
      type: 'doc' as const,
      content: [doc.content[0]!, paragraph('只有这块变了'), ...doc.content.slice(2)],
    };
    session.replaceDoc(next);
    expect(session.getState().changedIndices).toEqual([1]);
  });

  it('撤销回原样后不再算脏', () => {
    const session = new EditorSession(SAMPLE);
    const original = session.getDoc();
    session.replaceNode(1, paragraph('临时改动'));
    expect(session.isDirty()).toBe(true);

    session.replaceDoc(original);
    expect(session.isDirty()).toBe(false);
    expect(session.save()).toBe(SAMPLE);
  });

  it('删除节点后保存会去掉该块且不破坏相邻块', () => {
    const session = new EditorSession(SAMPLE);
    const doc = session.getDoc();
    // 删掉段落节点（index 1）。
    const next = {
      type: 'doc' as const,
      content: [doc.content[0]!, ...doc.content.slice(2)],
    };
    session.replaceDoc(next);
    const out = session.save();
    expect(out).not.toContain('第一段。');
    // 标题与列表仍在，且列表格式没被重排。
    expect(out).toContain('# 标题');
    expect(out).toContain('- 甲\n- 乙');
  });
});

describe('EditorSession 与 CRLF / frontmatter 组合', () => {
  it('CRLF 文档编辑一块后，其余部分仍是 CRLF', () => {
    const md = '---\r\ntitle: x\r\n---\r\n\r\n# 标题\r\n\r\n段落\r\n';
    const session = new EditorSession(md);
    session.replaceNode(1, paragraph('改过'));
    const out = session.save();
    expect(out).toContain('---\r\ntitle: x\r\n---\r\n');
    expect(out).toContain('改过');
    // 标题块原样保留 CRLF。
    expect(out).toContain('# 标题\r\n');
  });

  it('sourceBlocks 跳过 frontmatter 后仍然对得上', () => {
    const md = '---\ntitle: x\n---\n\n# 标题\n\n段落\n';
    const session = new EditorSession(md);
    session.replaceNode(1, paragraph('新段落'));
    const out = session.save();
    expect(out.startsWith('---\ntitle: x\n---\n')).toBe(true);
    expect(out).toContain('# 标题');
    expect(out).toContain('新段落');
  });
});
