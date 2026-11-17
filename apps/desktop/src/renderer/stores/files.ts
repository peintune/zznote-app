/**
 * 文件操作（UI-02）。
 *
 * 所有写操作都走 `window.zz.vault.*`，由主进程的 `core.Vault` 做路径守卫与原子写。
 * 这里只负责「组装路径 + 处理冲突 + 刷新树 + 同步标签」。
 */

import { defineStore } from 'pinia';
import { ref } from 'vue';

import { errorText, unwrap } from '../lib/ipc';
import { useTreeStore } from './tree';
import { useVaultStore } from './vault';

/** 新建笔记时的默认文件名，避免用户面对空输入框。 */
const NEW_NOTE_BASE = '未命名';
const NEW_FOLDER_BASE = '新建文件夹';

export const useFilesStore = defineStore('files', () => {
  const vault = useVaultStore();
  const tree = useTreeStore();

  /** 当前正在重命名的路径（供树组件高亮输入框）。 */
  const renaming = ref<string | null>(null);
  const busy = ref(false);
  const error = ref<string | null>(null);

  /**
   * 待确认的引用变更（CORE-02）。
   *
   * 重命名会影响其它笔记时，先弹清单让用户确认；`null` 表示没有待确认项。
   */
  const pendingRename = ref<{
    from: string;
    to: string;
    edits: { path: string; count: number; changes: { from: string; to: string; line: number }[] }[];
  } | null>(null);

  /** 清空错误（界面关掉 toast 时调用）。 */
  function clearError(): void {
    error.value = null;
  }

  /**
   * 在指定目录里生成一个不冲突的名字。
   *
   * 不能只判断「未命名.md 是否存在」——用户可能已有 `未命名 2.md`，
   * 这里从 base 开始递增，直到找到空位。
   */
  async function uniquePath(dir: string, base: string, ext = '.md'): Promise<string> {
    const siblings = new Set(
      (await unwrap(window.zz.vault.listFiles({ relPath: dir || undefined }))).entries.map(
        (entry) => entry.path.split('/').pop() ?? '',
      ),
    );

    let candidate = `${base}${ext}`;
    let index = 2;
    while (siblings.has(candidate)) {
      candidate = `${base} ${index}${ext}`;
      index += 1;
    }
    return joinPath(dir, candidate);
  }

  /** 新建笔记并打开。 */
  async function createNote(dir = ''): Promise<string | null> {
    return run(async () => {
      const relPath = await uniquePath(dir, NEW_NOTE_BASE);
      await unwrap(
        window.zz.vault.writeFile({
          relPath,
          content: `# ${NEW_NOTE_BASE}\n\n`,
          // 新建文件没有旧版本可比，force 明确表示「我知道这是新文件」。
          force: true,
        }),
      );
      // 强制刷新：目录可能已加载过，不 force 会命中缓存导致新文件不显示。
      await tree.load(dir, true);
      vault.openTab(relPath);
      // 新建后立刻进入重命名态，符合「先命名再写内容」的习惯。
      renaming.value = relPath;
      return relPath;
    });
  }

  /** 新建文件夹。 */
  async function createFolder(dir = ''): Promise<string | null> {
    return run(async () => {
      const relPath = await uniquePath(dir, NEW_FOLDER_BASE, '');
      await unwrap(window.zz.vault.mkdir({ relPath }));
      await tree.load(dir, true);
      return relPath;
    });
  }

  /**
   * 重命名（同目录内改文件名），带引用更新（CORE-02）。
   *
   * 流程：先算影响 → 有引用就弹清单确认 → 确认后才写。
   * 没有引用时直接改，不打扰用户。
   */
  async function rename(from: string, nextName: string): Promise<boolean> {
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === baseName(from)) {
      renaming.value = null;
      return false;
    }

    const dir = dirName(from);
    const ext = extensionOf(from);
    const to = joinPath(dir, ext && !trimmed.includes('.') ? `${trimmed}${ext}` : trimmed);

    // 先预览受影响的引用。失败不阻断重命名（引用更新是加分项，不是必需）。
    const edits: NonNullable<typeof pendingRename.value>['edits'] = [];
    try {
      const preview = await unwrap(window.zz.vault.previewRename({ from, to }));
      for (const edit of preview.edits) {
        edits.push({ path: edit.path, count: edit.count, changes: edit.changes });
      }
    } catch {
      // 预览失败时按「没有引用」处理，用户可以手动改（edits 保持空）。
    }

    renaming.value = null;

    if (edits.length > 0) {
      // 有引用：交给界面弹清单，等用户确认。
      pendingRename.value = { from, to, edits };
      return false;
    }

    return applyRename(from, to);
  }

  /** 真正执行重命名（不带引用更新，用于「没有引用」的情况）。 */
  async function applyRename(from: string, to: string): Promise<boolean> {
    const result = await run(async () => {
      await unwrap(window.zz.vault.move({ from, to }));
      vault.renameTab(from, to);
      await tree.load(dirName(from), true);
      await tree.load(dirName(to), true);
      return true;
    });
    return result ?? false;
  }

  /** 确认待定重命名（带引用更新）。 */
  async function confirmRename(): Promise<boolean> {
    const pending = pendingRename.value;
    if (!pending) return false;
    pendingRename.value = null;

    const result = await run(async () => {
      const data = await unwrap(
        window.zz.vault.renameWithRefs({ from: pending.from, to: pending.to }),
      );
      vault.renameTab(data.moved.from, data.moved.to);
      await tree.load(dirName(pending.from), true);
      await tree.load(dirName(pending.to), true);
      return true;
    });
    return result ?? false;
  }

  /** 取消待定重命名。 */
  function cancelRename(): void {
    pendingRename.value = null;
  }

  /** 移动到另一个目录（拖拽落点）。 */
  async function moveTo(from: string, targetDir: string): Promise<boolean> {
    const currentDir = dirName(from);
    if (currentDir === targetDir) return false;

    const result = await run(async () => {
      const to = joinPath(targetDir, baseName(from));
      await unwrap(window.zz.vault.move({ from, to }));
      vault.renameTab(from, to);
      await tree.load(currentDir, true);
      await tree.load(targetDir, true);
      return true;
    });
    return result ?? false;
  }

  /** 删除到回收站（core 保证不是永久删除）。 */
  async function remove(relPath: string): Promise<boolean> {
    const result = await run(async () => {
      await unwrap(window.zz.vault.deleteFile({ relPath }));
      vault.closeTab(relPath);
      await tree.load(dirName(relPath), true);
      return true;
    });
    return result ?? false;
  }

  /** 在系统文件管理器里显示（UI-03）。 */
  async function revealInFolder(relPath: string): Promise<boolean> {
    const result = await run(async () => {
      await unwrap(window.zz.vault.revealInFolder({ relPath }));
      return true;
    });
    return result ?? false;
  }

  /** 用系统默认应用打开（UI-03）；可执行文件会被主进程拒绝。 */
  async function openExternal(relPath: string): Promise<boolean> {
    const result = await run(async () => {
      const data = await unwrap(window.zz.vault.openExternalFile({ relPath }));
      if (!data.opened) throw new Error('系统无法打开这个文件');
      return true;
    });
    return result ?? false;
  }

  /** 统一包一层 busy / error。 */
  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    busy.value = true;
    error.value = null;
    try {
      return await action();
    } catch (caught) {
      error.value = errorText(caught);
      return null;
    } finally {
      busy.value = false;
    }
  }

  return {
    renaming,
    pendingRename,
    busy,
    error,
    clearError,
    confirmRename,
    cancelRename,
    createNote,
    createFolder,
    rename,
    moveTo,
    remove,
    revealInFolder,
    openExternal,
  };
});

// ---- 纯路径工具（导出便于测试） ----

export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

export function dirName(relPath: string): string {
  const index = relPath.lastIndexOf('/');
  return index < 0 ? '' : relPath.slice(0, index);
}

export function baseName(relPath: string): string {
  const index = relPath.lastIndexOf('/');
  return index < 0 ? relPath : relPath.slice(index + 1);
}

/** 扩展名（含点）；没有扩展名返回空串。 */
export function extensionOf(relPath: string): string {
  const base = baseName(relPath);
  const index = base.lastIndexOf('.');
  return index <= 0 ? '' : base.slice(index);
}
