/**
 * 脚注节点（ED-07）。
 *
 * 不起真实 Editor（node 环境没有 DOM），直接拿扩展注册的命令函数驱动 ProseMirror 状态：
 * 命令只依赖 `state` / `tr` / `dispatch`，这样就能覆盖编号避让、拒绝场景等分支。
 */

import { getSchema } from '@tiptap/core';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';

import { createEditorExtensions } from '../src/extensions';
import { FootnoteDef, FootnoteRef } from '../src/footnote';
import type { TiptapNode } from '../src/mapping-types';

const schema = getSchema(createEditorExtensions());

const para = (text: string): TiptapNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

function stateFor(content: TiptapNode[], at?: number): EditorState {
  const doc = schema.nodeFromJSON({ type: 'doc', content });
  return EditorState.create({ doc, selection: TextSelection.create(doc, at ?? 1) });
}

/** 运行 `insertFootnote`，返回 `[是否成功, 结果文档 JSON]`。 */
function insertFootnote(state: EditorState): [boolean, TiptapNode[]] {
  const commands = (
    FootnoteRef as unknown as {
      config: { addCommands: (this: object) => { insertFootnote: () => unknown } };
    }
  ).config.addCommands.call({ name: 'footnoteRef', options: {}, storage: {} });
  const run = commands.insertFootnote() as (props: {
    state: EditorState;
    tr: ReturnType<EditorState['tr']['setMeta']>;
    dispatch: () => void;
  }) => boolean;
  const tr = state.tr;
  const ok = run({ state, tr, dispatch: () => undefined });
  return [ok, (tr.doc.toJSON() as { content: TiptapNode[] }).content];
}

describe('insertFootnote', () => {
  it('在光标处放引用，并在文末追加空定义', () => {
    const [ok, content] = insertFootnote(stateFor([para('前言')], 3));
    expect(ok).toBe(true);
    expect(content[0]!.content).toEqual([
      { type: 'text', text: '前言' },
      { type: 'footnoteRef', attrs: { label: '1' } },
    ]);
    expect(content[1]).toEqual({
      type: 'footnoteDef',
      attrs: { label: '1' },
      content: [{ type: 'paragraph' }],
    });
  });

  it('编号避开已用的标签（引用和定义都算）', () => {
    const existing: TiptapNode[] = [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '甲' },
          { type: 'footnoteRef', attrs: { label: '1' } },
        ],
      },
      { type: 'footnoteDef', attrs: { label: '1' }, content: [para('注一')] },
      { type: 'footnoteDef', attrs: { label: '2' }, content: [para('注二')] },
    ];
    const [ok, content] = insertFootnote(stateFor(existing, 2));
    expect(ok).toBe(true);
    const labels = JSON.stringify(content);
    expect(labels).toContain('"label":"3"');
  });

  it('选中图片等非文字块时拒绝插入', () => {
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [{ type: 'blockMath', attrs: { latex: 'x' } }],
    });
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, 0) });
    const [ok, content] = insertFootnote(state);
    expect(ok).toBe(false);
    expect(content).toHaveLength(1);
  });
});

/** 取扩展注册的命令（node 环境没有 Editor，直接调命令函数）。 */
function command(
  node: typeof FootnoteRef | typeof FootnoteDef,
  name: string,
  ...args: unknown[]
): (props: { state: EditorState; tr: EditorState['tr']; dispatch?: () => void }) => boolean {
  const commands = (
    node as unknown as {
      config: { addCommands: (this: object) => Record<string, (...a: unknown[]) => unknown> };
    }
  ).config.addCommands.call({ name: 'x', options: {}, storage: {} });
  return commands[name]!(...args) as never;
}

const doc3: TiptapNode[] = [
  {
    type: 'paragraph',
    content: [
      { type: 'text', text: '甲' },
      { type: 'footnoteRef', attrs: { label: '1' } },
    ],
  },
  para('乙'),
  { type: 'footnoteDef', attrs: { label: '1' }, content: [para('注一')] },
];

describe('insertFootnote 的落点', () => {
  it('光标直接进入新定义，马上能写内容', () => {
    const state = stateFor([para('前言')], 3);
    const tr = state.tr;
    command(FootnoteRef, 'insertFootnote')({ state, tr, dispatch: () => undefined });
    const $from = tr.selection.$from;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.node($from.depth - 1).type.name).toBe('footnoteDef');
  });

  it('已有定义时，新定义接在最后一个后面，脚注保持成一组', () => {
    const state = stateFor(doc3, 2);
    const tr = state.tr;
    command(FootnoteRef, 'insertFootnote')({ state, tr, dispatch: () => undefined });
    const types = (tr.doc.toJSON() as { content: TiptapNode[] }).content.map((n) => n.type);
    expect(types).toEqual(['paragraph', 'paragraph', 'footnoteDef', 'footnoteDef']);
  });

  it('末尾有 TrailingNode 的空段落时，新定义放在它前面，不夹空行', () => {
    const state = stateFor([para('前言'), { type: 'paragraph' }], 3);
    const tr = state.tr;
    command(FootnoteRef, 'insertFootnote')({ state, tr, dispatch: () => undefined });
    const types = (tr.doc.toJSON() as { content: TiptapNode[] }).content.map((n) => n.type);
    expect(types).toEqual(['paragraph', 'footnoteDef', 'paragraph']);
  });

  it('光标就在末尾那个空段落里时，定义必须排在它后面', () => {
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [para('前言'), { type: 'paragraph' }],
    });
    // 文档总长 6：第二个（空）段落的内部位置是 5。位置 6 是文档边界，不在文字块里。
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 5) });
    const tr = state.tr;
    command(FootnoteRef, 'insertFootnote')({ state, tr, dispatch: () => undefined });
    const types = (tr.doc.toJSON() as { content: TiptapNode[] }).content.map((n) => n.type);
    expect(types).toEqual(['paragraph', 'paragraph', 'footnoteDef']);
  });
});

describe('goToFootnoteDef', () => {
  it('光标落到定义正文末尾', () => {
    const state = stateFor(doc3, 1);
    const tr = state.tr;
    const ok = command(
      FootnoteDef,
      'goToFootnoteDef',
      '1',
    )({ state, tr, dispatch: () => undefined });
    expect(ok).toBe(true);
    const $from = tr.selection.$from;
    expect($from.node($from.depth - 1).type.name).toBe('footnoteDef');
    expect($from.parentOffset).toBe($from.parent.content.size);
  });

  it('标签不存在时返回 false，选区不动', () => {
    const state = stateFor(doc3, 1);
    const tr = state.tr;
    expect(
      command(FootnoteDef, 'goToFootnoteDef', '99')({ state, tr, dispatch: () => undefined }),
    ).toBe(false);
    expect(tr.selection.from).toBe(1);
  });
});

describe('定义开头按 Backspace', () => {
  /** 光标放到第 n 个 footnoteDef 的第一个段落开头。 */
  function atDefStart(content: TiptapNode[]): EditorState {
    const doc = schema.nodeFromJSON({ type: 'doc', content });
    let pos = -1;
    doc.descendants((node, p) => {
      if (pos === -1 && node.type.name === 'footnoteDef') pos = p + 2;
    });
    return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
  }

  it('非空：吞掉按键，什么都不改（防止并进上一段、引用变孤儿）', () => {
    const state = atDefStart(doc3);
    const tr = state.tr;
    const handled = command(
      FootnoteDef,
      'backspaceInFootnote',
    )({ state, tr, dispatch: () => undefined });
    expect(handled).toBe(true);
    expect(tr.docChanged).toBe(false);
  });

  it('空定义：连同对应的引用一起删', () => {
    const state = atDefStart([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '甲' },
          { type: 'footnoteRef', attrs: { label: '1' } },
        ],
      },
      { type: 'footnoteDef', attrs: { label: '1' }, content: [{ type: 'paragraph' }] },
    ]);
    const tr = state.tr;
    command(FootnoteDef, 'backspaceInFootnote')({ state, tr, dispatch: () => undefined });
    const out = (tr.doc.toJSON() as { content: TiptapNode[] }).content;
    expect(out).toHaveLength(1);
    expect(JSON.stringify(out)).not.toContain('footnote');
  });

  it('空定义不影响别的标签的引用', () => {
    const state = atDefStart([
      {
        type: 'paragraph',
        content: [
          { type: 'footnoteRef', attrs: { label: '1' } },
          { type: 'footnoteRef', attrs: { label: '2' } },
        ],
      },
      { type: 'footnoteDef', attrs: { label: '1' }, content: [{ type: 'paragraph' }] },
      { type: 'footnoteDef', attrs: { label: '2' }, content: [para('保留')] },
    ]);
    const tr = state.tr;
    command(FootnoteDef, 'backspaceInFootnote')({ state, tr, dispatch: () => undefined });
    const flat = JSON.stringify(tr.doc.toJSON());
    expect(flat).toContain('"label":"2"');
    expect(flat).not.toContain('"label":"1"');
  });

  it('光标不在定义开头时不处理，交给默认行为', () => {
    const state = stateFor(doc3, 2);
    const tr = state.tr;
    expect(
      command(FootnoteDef, 'backspaceInFootnote')({ state, tr, dispatch: () => undefined }),
    ).toBe(false);
  });

  it('有选区时不处理', () => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: doc3 });
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1, 2) });
    const tr = state.tr;
    expect(
      command(FootnoteDef, 'backspaceInFootnote')({ state, tr, dispatch: () => undefined }),
    ).toBe(false);
  });
});

describe('脚注节点的 HTML 描述', () => {
  const spec = (node: typeof FootnoteRef | typeof FootnoteDef) =>
    (
      node as unknown as {
        config: {
          parseHTML: () => unknown[];
          renderHTML: (props: unknown) => unknown;
          addAttributes: () => Record<
            string,
            { parseHTML: (el: unknown) => string; renderHTML: (a: unknown) => unknown }
          >;
        };
      }
    ).config;

  it('引用渲染成 sup，带标签', () => {
    const config = spec(FootnoteRef);
    const out = config.renderHTML.call(
      { options: {} },
      { node: { attrs: { label: 'Ab' } }, HTMLAttributes: { 'data-label': 'Ab' } },
    ) as unknown[];
    expect(out[0]).toBe('sup');
    expect(out[2]).toBe('Ab');
    expect(config.parseHTML()).toEqual([{ tag: 'sup[data-type="footnote-ref"]' }]);
  });

  it('定义渲染成「标签 + 正文」两部分', () => {
    const config = spec(FootnoteDef);
    const out = config.renderHTML.call(
      { options: {} },
      { node: { attrs: { label: '7' } }, HTMLAttributes: {} },
    ) as unknown[];
    expect(out[0]).toBe('div');
    expect(JSON.stringify(out)).toContain('[7]');
    expect(config.parseHTML()).toEqual([
      { tag: 'div[data-type="footnote-def"]', contentElement: '.zz-footnote-body' },
    ]);
  });

  it('标签属性可从 HTML 读回，缺省为 1', () => {
    for (const node of [FootnoteRef, FootnoteDef]) {
      const label = spec(node).addAttributes.call({ options: {} }).label!;
      expect(label.parseHTML({ getAttribute: () => 'x' })).toBe('x');
      expect(label.parseHTML({ getAttribute: () => null })).toBe('1');
      expect(label.renderHTML({ label: 'x' })).toEqual({ 'data-label': 'x' });
      expect(label.renderHTML({})).toEqual({ 'data-label': '1' });
    }
  });
});
