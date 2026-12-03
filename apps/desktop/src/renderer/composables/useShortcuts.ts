/**
 * 应用级快捷键（RET-01 / AI-08 / 手册 04）。
 *
 * 从 `AppShell` 抽出：八个快捷键加起来 60 行，把外壳推过 300 行上限。
 * 更重要的是它们**共享一个前提**——先判断 `metaKey || ctrlKey`，
 * 再按 key 分派。分散在组件里容易漏掉某个分支的前置判断（比如忘了
 * `preventDefault` 就让浏览器抢走 Cmd+F）。
 *
 * ## 为什么有些键要 `!event.shiftKey`
 *
 * `Cmd+P` 与 `Cmd+Shift+P` 常被不同功能占用。这里显式判断，不靠
 * 「先匹配先赢」的顺序——顺序一改行为就变，这类 bug 很难查。
 */

export interface ShortcutActions {
  /** Cmd+P：快速打开文件。 */
  openQuickSearch: () => void;
  /** Cmd+Shift+F：全文搜索。 */
  openFullSearch: () => void;
  /** Cmd+J：问笔记（AI-08）。 */
  toggleAsk: () => void;
  toggleAssistantWindow: () => void;
  isAssistantShortcut: (event: KeyboardEvent) => boolean;
  /** Cmd+,：设置。 */
  openSettings: () => void;
  /** Cmd+Shift+I：导入。 */
  openImport: () => void;
  /** Cmd+Shift+H：历史版本（没有打开的笔记时忽略）。 */
  openHistory: () => void;
  /** Cmd+Shift+D：今日日记。 */
  openDaily: () => void;
  /** Cmd+E：导出当前笔记（返回要导出的路径，null 表示忽略）。 */
  exportCurrent: () => string | null;
  /** 收到导出路径后打开导出对话框。 */
  onExport: (path: string) => void;
}

export function createShortcutHandler(actions: ShortcutActions): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent): void => {
    if (actions.isAssistantShortcut(event)) {
      event.preventDefault();
      if (!event.repeat) actions.toggleAssistantWindow();
      return;
    }
    // 只处理带修饰键的组合：无修饰的按键属于编辑器/输入框。
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();

    if (key === 'p' && !event.shiftKey) {
      event.preventDefault();
      actions.openQuickSearch();
      return;
    }
    if (key === 'f' && event.shiftKey) {
      event.preventDefault();
      actions.openFullSearch();
      return;
    }
    if (key === 'j' && !event.altKey && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) actions.toggleAsk();
      return;
    }
    if (key === ',') {
      event.preventDefault();
      actions.openSettings();
      return;
    }
    if (key === 'i' && event.shiftKey) {
      event.preventDefault();
      actions.openImport();
      return;
    }
    if (key === 'h' && event.shiftKey) {
      event.preventDefault();
      actions.openHistory();
      return;
    }
    if (key === 'd' && event.shiftKey) {
      event.preventDefault();
      actions.openDaily();
      return;
    }
    if (key === 'e' && !event.shiftKey) {
      const path = actions.exportCurrent();
      if (path) {
        event.preventDefault();
        actions.onExport(path);
      }
    }
  };
}
