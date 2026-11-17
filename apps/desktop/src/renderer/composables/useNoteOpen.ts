/**
 * 笔记的打开与关闭（UI-07）。
 *
 * 从 `AppShell` 抽出：加上未保存拦截后，这段逻辑（含注释）占了 60 多行，
 * 把外壳推过 300 行上限。抽出来也让「打开/关闭必须先过拦截」这个约束
 * 集中在一处——散在组件里很容易被后来的调用方绕过（这正是上一版丢内容的原因）。
 */

import { useUnsavedGuard } from './useUnsavedGuard';
import { useVaultStore } from '../stores/vault';

export interface NoteOpenOptions {
  /** 打开前要收起设置页（设置页是独立视图）。 */
  closeSettings: () => void;
  /** 保存当前笔记；由 `NoteEditor` 提供。 */
  saveActive: () => Promise<void>;
}

export interface NoteOpenApi {
  /** 未保存拦截的状态（模板里渲染确认框用）。 */
  unsaved: ReturnType<typeof useUnsavedGuard>;
  /** 打开笔记（带未保存拦截）。 */
  open: (relPath: string) => void;
  /** 关闭标签（带未保存拦截）。 */
  close: (relPath: string) => void;
}

export function useNoteOpen(options: NoteOpenOptions): NoteOpenApi {
  const { closeSettings, saveActive } = options;
  const vault = useVaultStore();

  const unsaved = useUnsavedGuard({
    // 用户确认之后真正执行的动作。
    perform: (action) => {
      if (action.kind === 'close-tab') {
        vault.closeTab(action.relPath);
        return;
      }
      closeSettings();
      vault.openTab(action.relPath);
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
    closeSettings();
    vault.openTab(relPath);
  }

  /** 关闭标签。旧版由 `AppTabBar` 直接调 `vault.closeTab`，会绕过拦截。 */
  function close(relPath: string): void {
    if (!unsaved.guard({ kind: 'close-tab', relPath })) return;
    vault.closeTab(relPath);
  }

  return { unsaved, open, close };
}
