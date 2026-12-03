import { useUnsavedGuard } from './useUnsavedGuard';
import { useFilesStore } from '../stores/files';
import { useVaultStore } from '../stores/vault';

export interface NoteOpenOptions {
  /** 打开前要收起设置页（设置页是独立视图）。 */
  closeSettings: () => void;
  /** 保存当前文件。 */
  saveActive: () => Promise<void>;
}

export function useNoteOpen(options: NoteOpenOptions) {
  const { closeSettings, saveActive } = options;
  const vault = useVaultStore();
  const files = useFilesStore();

  const unsaved = useUnsavedGuard({
    perform: async (action, discardedPath) => {
      if (action.kind === 'close-tabs') {
        vault.closeTabs(action.relPaths, action.preferred);
        return;
      }
      const path =
        action.kind === 'create-note' ? await files.createNote(action.dir) : action.relPath;
      if (path) switchTo(path, discardedPath);
    },
    saveActive,
  });

  /**
   * 打开笔记。
   *
   * **拦截必须在切换之前**：切完再提示就晚了，编辑器已经把新文档装进去，
   * 旧内容早被覆盖。打开同一篇不拦截（点当前标签不该弹框）。
   */
  function open(relPath: string): void {
    const current = vault.activePath;
    if (current && current !== relPath && !unsaved.guard({ kind: 'switch-note', relPath })) {
      return;
    }
    switchTo(relPath);
  }

  function switchTo(relPath: string, discardedPath?: string): void {
    if (discardedPath) vault.setDirty(discardedPath, false);
    closeSettings();
    vault.openTab(relPath);
  }

  async function createNote(dir: string): Promise<void> {
    if (!unsaved.guard({ kind: 'create-note', dir })) return;
    const path = await files.createNote(dir);
    if (path) switchTo(path);
  }

  function close(relPath: string): void {
    closeTabs([relPath]);
  }

  function closeTabs(relPaths: string[], preferred?: string): void {
    if (relPaths.length === 0 || !unsaved.guard({ kind: 'close-tabs', relPaths, preferred })) {
      return;
    }
    vault.closeTabs(relPaths, preferred);
  }

  return { unsaved, open, close, closeTabs, createNote };
}
