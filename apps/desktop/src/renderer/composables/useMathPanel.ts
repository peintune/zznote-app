/**
 * 公式编辑面板的状态与落地逻辑（ED-07）。
 *
 * 从 `TiptapEditor.vue` 抽出来：那个组件已经贴着 300 行上限，
 * 而这部分只依赖「编辑器实例」与「被点的公式」，没有任何界面状态，单独成文件更清楚。
 */

import type { MathClickInfo } from '@zznote/editor';
import { ref, type Ref } from 'vue';

/** 面板位置 + 被点公式的信息。 */
export type MathPanelState = MathClickInfo & { x: number; y: number };

/** 本函数只用到编辑器的这几个能力，不绑定具体的 Tiptap 类型。 */
interface MathEditorLike {
  isEditable: boolean;
  view: { coordsAtPos: (pos: number) => { left: number; bottom: number } };
  chain: () => {
    focus: () => MathChain;
  };
}

interface MathChain {
  updateInlineMath: (options: { latex: string; pos: number }) => MathChain;
  updateBlockMath: (options: { latex: string; pos: number }) => MathChain;
  deleteInlineMath: (options: { pos: number }) => MathChain;
  deleteBlockMath: (options: { pos: number }) => MathChain;
  run: () => boolean;
}

export function useMathPanel(getEditor: () => MathEditorLike | null | undefined): {
  state: Ref<MathPanelState | null>;
  open: (info: MathClickInfo) => void;
  apply: (latex: string | null) => void;
  close: () => void;
} {
  const state = ref<MathPanelState | null>(null);

  /** 点击公式：只读模式下不弹；面板贴在公式下方 6px。 */
  function open(info: MathClickInfo): void {
    const editor = getEditor();
    if (!editor?.isEditable) return;
    const coords = editor.view.coordsAtPos(info.pos);
    state.value = { ...info, x: coords.left, y: coords.bottom + 6 };
  }

  /** 确认：`latex` 为 `null` 表示删除这个公式。 */
  function apply(latex: string | null): void {
    const target = state.value;
    const editor = getEditor();
    state.value = null;
    if (!target || !editor) return;

    const chain = editor.chain().focus();
    const pos = target.pos;
    if (latex === null) {
      if (target.kind === 'inline') chain.deleteInlineMath({ pos }).run();
      else chain.deleteBlockMath({ pos }).run();
    } else if (target.kind === 'inline') {
      chain.updateInlineMath({ latex, pos }).run();
    } else {
      chain.updateBlockMath({ latex, pos }).run();
    }
  }

  function close(): void {
    state.value = null;
  }

  return { state, open, apply, close };
}
