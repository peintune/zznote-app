/**
 * 问笔记范围的界面侧模型（AI-12）。
 *
 * 界面只有三种选择：整个库 / 当前文件夹 / 当前这一篇。把它们翻译成 `ai.ask` 的
 * `scope` 参数是纯函数，单独放这里以便直接断言——尤其是「选了当前这篇但此刻没有打开
 * 笔记」这种边界：必须回退成整个库，而不是发一个空的 `file`。
 */

export type ScopeKind = 'vault' | 'folder' | 'file';

/** 发给主进程的范围；缺省字段表示不限制。 */
export interface AskScopeInput {
  file?: string;
  folder?: string;
  includeCode?: boolean;
}

/** 文件所在的文件夹（相对路径，库根返回空串）。 */
export function folderOf(relPath: string): string {
  const slash = relPath.lastIndexOf('/');
  return slash < 0 ? '' : relPath.slice(0, slash);
}

/**
 * 某种选择在当前上下文里是否可用。
 *
 * - 「当前这篇」需要有一篇打开着的**Markdown/文本**笔记（图片、PDF 查看器里没有可问的正文）；
 * - 「当前文件夹」需要打开着笔记，并且那篇不在库根（库根的文件夹范围就是整个库，没有意义）。
 */
export function availableScopes(activePath: string | null): ScopeKind[] {
  const kinds: ScopeKind[] = ['vault'];
  if (activePath === null) return kinds;
  if (folderOf(activePath) !== '') kinds.push('folder');
  kinds.push('file');
  return kinds;
}

/**
 * 把选择翻译成 `ai.ask` 的范围。
 *
 * 选择不可用时（比如选了「当前这篇」之后关掉了那篇）**回退为整个库**，
 * 而不是发一个指向不存在文件的范围：后者会得到「没找到」，用户却以为是检索坏了。
 */
export function toAskScope(
  choice: ScopeKind,
  activePath: string | null,
  includeCode: boolean,
): AskScopeInput | undefined {
  const scope: AskScopeInput = {};
  if (includeCode) scope.includeCode = true;

  if (choice === 'file' && activePath !== null) scope.file = activePath;
  else if (choice === 'folder' && activePath !== null && folderOf(activePath) !== '') {
    scope.folder = folderOf(activePath);
  }
  return Object.keys(scope).length === 0 ? undefined : scope;
}
