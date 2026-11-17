/**
 * 表格工具条的显示位置与动作（ED-07）。
 *
 * 光标进入表格时，工具条贴在整张表的上方；光标离开就消失。
 * 逻辑从组件里抽出来，一是 `TiptapEditor.vue` 已接近 300 行上限，
 * 二是「算位置」只依赖编辑器的几个方法，可以不绑定具体 Tiptap 类型。
 */

import { ref, type Ref } from 'vue';

/** 工具条位置（视口坐标）。 */
export interface TableToolbarPosition {
  x: number;
  y: number;
}

/** 本函数用到的编辑器能力。 */
interface TableEditorLike {
  isEditable: boolean;
  isActive: (name: string) => boolean;
  view: {
    domAtPos: (pos: number) => { node: Node };
  };
  state: {
    selection: {
      $from: {
        depth: number;
        node: (d: number) => { type: { name: string } };
        before: (d: number) => number;
      };
    };
  };
  chain: () => TableChain;
}

type TableChain = {
  focus: () => TableChain;
  run: () => boolean;
} & Record<string, (...args: unknown[]) => TableChain>;

/** 工具条上的动作名，与 Tiptap 表格命令一一对应。 */
export type TableAction =
  | 'addRowBefore'
  | 'addRowAfter'
  | 'addColumnBefore'
  | 'addColumnAfter'
  | 'deleteRow'
  | 'deleteColumn'
  | 'toggleHeaderRow'
  | 'deleteTable';

export function useTableToolbar(getEditor: () => TableEditorLike | null | undefined): {
  position: Ref<TableToolbarPosition | null>;
  refresh: () => void;
  run: (action: TableAction) => void;
} {
  const position = ref<TableToolbarPosition | null>(null);

  /** 找到光标所在的 `<table>` 元素；不在表格里返回 null。 */
  function tableElement(editor: TableEditorLike): HTMLElement | null {
    const { $from } = editor.state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name !== 'table') continue;
      const dom = editor.view.domAtPos($from.before(depth) + 1).node;
      const element = dom instanceof HTMLElement ? dom : dom.parentElement;
      return element?.closest('table') ?? null;
    }
    return null;
  }

  /** 选区或内容变化后调用：重新判断要不要显示、显示在哪。 */
  function refresh(): void {
    const editor = getEditor();
    if (!editor?.isEditable || !editor.isActive('table')) {
      position.value = null;
      return;
    }
    const table = tableElement(editor);
    if (!table) {
      position.value = null;
      return;
    }
    const rect = table.getBoundingClientRect();
    // 贴在表格上沿之上 34px（工具条自身高度约 30px）；顶到视口外时改放到表格内顶部。
    const above = rect.top - 36;
    position.value = { x: Math.max(8, rect.left), y: above >= 8 ? above : rect.top + 4 };
  }

  function run(action: TableAction): void {
    const editor = getEditor();
    if (!editor) return;
    editor.chain().focus()[action]!().run();
    refresh();
  }

  return { position, refresh, run };
}
