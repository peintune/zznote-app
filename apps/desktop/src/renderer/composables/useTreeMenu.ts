/**
 * 文件树上下文菜单（UI-02 / UI-03）。
 *
 * 抽成 composable 而不是塞在 AppSidebar 里：菜单状态、菜单项构造、动作分发
 * 是完整的一块逻辑，放回组件会让组件超出 300 行上限，也不便单独推理。
 *
 * 菜单分组和旧版一致（手册 13 的 UI-02 映射）：
 *   新建笔记 / 新建文件夹 → 系统打开 → 重命名 / 显示所在目录 → 移动到回收站
 * 「系统打开」只对文件出现；目录没有「用系统应用打开」这个语义。
 * 删除**一定**是「移动到回收站」，不提供永久删除——手册硬性规则 12。
 */

import { computed, ref, type ComputedRef, type Ref } from 'vue';

import { t } from '../i18n/zh-CN';
import type { MenuItem } from '../components/context-menu-types';
import { useFilesStore } from '../stores/files';
import type { TreeEntry } from '../stores/tree';

/** 根目录伪条目：空白处右键时用它代表「在根上操作」。 */
export const ROOT_ENTRY: TreeEntry = {
  path: '',
  name: '',
  kind: 'directory',
  size: 0,
  mtimeMs: 0,
};

export interface MenuState {
  x: number;
  y: number;
  entry: TreeEntry;
}

export interface TreeMenuApi {
  state: Ref<MenuState | null>;
  items: ComputedRef<MenuItem[]>;
  open: (payload: { entry: TreeEntry; x: number; y: number }) => void;
  openOnBlank: (event: MouseEvent) => void;
  close: () => void;
  select: (key: string) => Promise<void>;
}

export function useTreeMenu(createNote: (dir: string) => void): TreeMenuApi {
  const files = useFilesStore();
  const state = ref<MenuState | null>(null);

  /**
   * 菜单项随目标类型变化：
   * - 文件没有「在此新建」，但有「系统打开」；
   * - 根目录伪条目没有名字可改，也没有所在目录可显示（它自己就是）。
   */
  const items = computed<MenuItem[]>(() => {
    const entry = state.value?.entry;
    const isDir = entry?.kind === 'directory';
    const isRoot = entry?.path === '';

    if (!isDir) {
      return [
        { key: 'open-external', label: t('treeOpenExternal'), icon: 'external' },
        { key: 'divider-a', label: '', divider: true },
        { key: 'rename', label: t('treeRename'), icon: 'edit', hint: 'F2' },
        { key: 'reveal', label: t('treeRevealInFolder'), icon: 'folder-open' },
        { key: 'divider-b', label: '', divider: true },
        { key: 'trash', label: t('treeMoveToTrash'), icon: 'trash', danger: true },
      ];
    }

    const dirItems: MenuItem[] = [
      { key: 'new-note', label: t('treeNewNote'), icon: 'note' },
      { key: 'new-folder', label: t('treeNewFolder'), icon: 'folder' },
      { key: 'divider-a', label: '', divider: true },
      { key: 'reveal', label: t('treeRevealInFolder'), icon: 'folder-open' },
    ];

    // 根目录是可操作的目标（新建等），但不能重命名、也不能移进回收站。
    if (isRoot) return dirItems;

    return [
      ...dirItems,
      { key: 'rename', label: t('treeRename'), icon: 'edit' },
      { key: 'divider-b', label: '', divider: true },
      { key: 'trash', label: t('treeMoveToTrash'), icon: 'trash', danger: true },
    ];
  });

  function open(payload: { entry: TreeEntry; x: number; y: number }): void {
    state.value = { x: payload.x, y: payload.y, entry: payload.entry };
  }

  function openOnBlank(event: MouseEvent): void {
    event.preventDefault();
    state.value = { x: event.clientX, y: event.clientY, entry: ROOT_ENTRY };
  }

  function close(): void {
    state.value = null;
  }

  async function select(key: string): Promise<void> {
    const entry = state.value?.entry;
    close();
    if (!entry) return;

    const isDir = entry.kind === 'directory';
    const dir = isDir ? entry.path : parentOf(entry.path);

    switch (key) {
      case 'new-note':
        createNote(dir);
        break;
      case 'new-folder':
        await files.createFolder(dir);
        break;
      case 'rename':
        if (entry.path) files.renaming = entry.path;
        break;
      case 'reveal':
        // 根目录也要能显示：传空串表示库根，主进程会 openPath 它。
        await files.revealInFolder(entry.path);
        break;
      case 'open-external':
        if (!isDir && entry.path) await files.openExternal(entry.path);
        break;
      case 'trash':
        // 「移动到回收站」不做二次确认：能撤销（系统回收站里），
        // 而多一次弹窗会让高频的删改变慢。
        if (entry.path) await files.remove(entry.path);
        break;
      default:
        break;
    }
  }

  return { state, items, open, openOnBlank, close, select };
}

function parentOf(relPath: string): string {
  const index = relPath.lastIndexOf('/');
  return index < 0 ? '' : relPath.slice(0, index);
}
