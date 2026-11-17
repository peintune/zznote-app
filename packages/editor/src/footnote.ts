/**
 * 脚注节点（ED-07）。
 *
 * Tiptap 没有官方脚注扩展（`@tiptap/extension-footnotes` 在 npm 上 404），
 * 所以自己写两个最小节点，对应 mdast 的 `footnoteReference` / `footnoteDefinition`：
 *
 * - `footnoteRef`：行内原子节点，显示成上标 `1`；
 * - `footnoteDef`：块节点，内容是若干块，左侧带 `[1]` 标签。
 *
 * 标签 `label` 保持原文大小写（`[^Abc]` 往返不改写），匹配关系由 Markdown 决定，
 * 编辑器不做自动编号重排。
 *
 * 脚注的定义在文档末尾、引用在正文里，两处离得远，所以光有节点不够用，还要有：
 * - 新建后光标直接落进定义，用户马上能写内容；
 * - 点引用、点定义左边的 `[1]` 标签，都把光标送进该脚注的正文（这两处自己是不可编辑的，
 *   不处理的话点上去毫无反应，用户会以为脚注改不了）；
 * - 定义开头按 Backspace 不能把它并进上一段（那会让引用变成孤儿、内容混进正文）；
 *   定义为空时再按一次 Backspace，连同它的引用一起删掉。
 *
 * 本文件只描述节点与命令，不碰 DOM（`renderHTML` 返回的是数组描述），
 * 所以 Node 侧（评测、MCP）也能 import；点击事件由渲染层转成这里的命令。
 */

import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as PMNode, NodeType } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    footnote: {
      /** 在光标处插入脚注引用，在文末追加空定义，并把光标放进定义里。 */
      insertFootnote: () => ReturnType;
      /** 光标跳到该标签的定义末尾。找不到定义返回 false。 */
      goToFootnoteDef: (label: string) => ReturnType;
      /** 定义开头的 Backspace：空定义连同引用一起删，非空定义什么都不做。 */
      backspaceInFootnote: () => ReturnType;
    };
  }
}

/** 取下一个没被占用的数字标签。 */
function nextLabel(used: ReadonlySet<string>): string {
  let n = 1;
  while (used.has(String(n))) n += 1;
  return String(n);
}

/** 找某个标签的定义（节点与位置）。 */
function findDef(doc: PMNode, label: string): { pos: number; node: PMNode } | null {
  let found: { pos: number; node: PMNode } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'footnoteDef' && String(node.attrs.label) === label) {
      found = { pos, node };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * 新定义放哪里：
 * 1. 已有定义就接在最后一个后面，脚注保持成一组；
 * 2. 否则放在文档末尾；若末尾是 TrailingNode 补的空段落且光标不在里面，放在它前面，
 *    免得正文与脚注之间夹一个空行。光标在里面时（用户刚在末尾按了回车来写脚注）
 *    引用会落进那个段落，定义必须排在它后面。
 */
function defInsertPos(doc: PMNode, cursor: number, defType: NodeType): number {
  let lastDefEnd = -1;
  doc.forEach((child, offset) => {
    if (child.type === defType) lastDefEnd = offset + child.nodeSize;
  });
  if (lastDefEnd !== -1) return lastDefEnd;

  const last = doc.lastChild;
  if (last && last.type.name === 'paragraph' && last.content.size === 0) {
    const lastStart = doc.content.size - last.nodeSize;
    if (cursor <= lastStart) return lastStart;
  }
  return doc.content.size;
}

export const FootnoteRef = Node.create({
  name: 'footnoteRef',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      label: {
        default: '1',
        parseHTML: (element) => element.getAttribute('data-label') ?? '1',
        renderHTML: (attributes) => ({ 'data-label': String(attributes.label ?? '1') }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'sup[data-type="footnote-ref"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'sup',
      mergeAttributes(HTMLAttributes, { 'data-type': 'footnote-ref' }),
      String(node.attrs.label),
    ];
  },

  addCommands() {
    return {
      insertFootnote:
        () =>
        ({ state, tr, dispatch }) => {
          const { schema, doc, selection } = state;
          const refType = schema.nodes.footnoteRef;
          const defType = schema.nodes.footnoteDef;
          const paragraph = schema.nodes.paragraph;
          if (!refType || !defType || !paragraph) return false;
          // 引用是行内节点，光标不在文字块里（比如选中了图片）就不插。
          if (!selection.$from.parent.inlineContent) return false;

          const used = new Set<string>();
          doc.descendants((node) => {
            if (node.type === refType || node.type === defType) used.add(String(node.attrs.label));
          });
          const label = nextLabel(used);

          if (dispatch) {
            // 先放定义，再在光标处放引用：`tr.selection` 会随第一步自动映射，位置不会错。
            tr.insert(
              defInsertPos(doc, selection.from, defType),
              defType.create({ label }, paragraph.create()),
            );
            tr.replaceSelectionWith(refType.create({ label }), false);

            // 光标放进新定义：用户下一步一定是写脚注内容。定义在文档末尾，
            // 长文档里离引用很远，不跳过去的话用户根本不知道内容该往哪写。
            const def = findDef(tr.doc, label);
            if (def) tr.setSelection(TextSelection.create(tr.doc, def.pos + 2)).scrollIntoView();
          }
          return true;
        },
    };
  },
});

export const FootnoteDef = Node.create({
  name: 'footnoteDef',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      label: {
        default: '1',
        parseHTML: (element) => element.getAttribute('data-label') ?? '1',
        renderHTML: (attributes) => ({ 'data-label': String(attributes.label ?? '1') }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="footnote-def"]', contentElement: '.zz-footnote-body' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'footnote-def' }),
      ['span', { class: 'zz-footnote-label', contenteditable: 'false' }, `[${node.attrs.label}]`],
      ['div', { class: 'zz-footnote-body' }, 0],
    ];
  },

  addCommands() {
    return {
      goToFootnoteDef:
        (label) =>
        ({ tr, dispatch }) => {
          const def = findDef(tr.doc, label);
          if (!def) return false;
          if (dispatch) {
            // 定义末尾（最后一个子块的末尾）：用户通常是要接着写，而不是从头改。
            const end = def.pos + def.node.nodeSize - 1;
            tr.setSelection(TextSelection.near(tr.doc.resolve(end), -1)).scrollIntoView();
          }
          return true;
        },

      backspaceInFootnote:
        () =>
        ({ state, tr, dispatch }) => {
          const { selection } = state;
          if (!selection.empty) return false;
          const { $from } = selection;

          // 只处理「光标在定义的第一个子段落的最开头」这一种情形，其余交给默认行为。
          let defDepth = -1;
          for (let d = $from.depth; d > 0; d -= 1) {
            if ($from.node(d).type.name === 'footnoteDef') {
              defDepth = d;
              break;
            }
          }
          if (defDepth === -1) return false;
          if ($from.depth !== defDepth + 1 || $from.parentOffset !== 0) return false;
          if ($from.index(defDepth) !== 0) return false;

          const def = $from.node(defDepth);
          const empty = def.childCount === 1 && def.firstChild!.content.size === 0;

          // 非空：吞掉这次按键。默认的 Backspace 会把定义并进上一段，
          // 内容混进正文、引用变成孤儿，比什么都不做糟得多。
          if (!empty) return true;

          if (dispatch) {
            const label = String(def.attrs.label);
            const defStart = $from.before(defDepth);
            // 从后往前删，前面的位置不会因后面的删除而错位。
            const ranges: { from: number; to: number }[] = [
              { from: defStart, to: defStart + def.nodeSize },
            ];
            state.doc.descendants((node, pos) => {
              if (node.type.name === 'footnoteRef' && String(node.attrs.label) === label) {
                ranges.push({ from: pos, to: pos + node.nodeSize });
              }
              return true;
            });
            ranges.sort((a, b) => b.from - a.from);
            for (const range of ranges) tr.delete(range.from, range.to);

            const safe = Math.min(defStart, tr.doc.content.size);
            tr.setSelection(TextSelection.near(tr.doc.resolve(safe), -1)).scrollIntoView();
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => editor.commands.backspaceInFootnote(),
    };
  },
});
