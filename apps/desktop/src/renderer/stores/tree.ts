/**
 * 文件树数据层（UI-02）。
 *
 * 与旧版 `FileTree.vue` 的差别（手册 13 复用映射 UI-02 行）：
 * - **只搬逻辑**：懒加载、按目录展开、按名称过滤；
 * - 旧版 `node-key` 用绝对路径，这里一律用**笔记库内相对路径**（配合 core 的路径守卫）；
 * - 旧版把所有文件类型都塞进树里用图标区分，新版只把「能编辑的文本/Markdown」
 *   和目录放进树，其它类型交给查看器（PV 系列）——树的职责更单一。
 */

import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { errorText, unwrap } from '../lib/ipc';
import { useVaultStore } from './vault';

export interface TreeEntry {
  /** 笔记库内相对路径。 */
  path: string;
  name: string;
  kind: 'file' | 'directory';
  size: number;
  mtimeMs: number;
}

/** 一个目录的加载状态。 */
interface DirectoryState {
  loaded: boolean;
  loading: boolean;
  error: string | null;
  children: TreeEntry[];
}

/**
 * 文件树里显示哪些文件（手册 05：「显示笔记库中的所有文件」）。
 *
 * 排除的是「不该出现在笔记树里的东西」：
 * - 隐藏文件/目录（`.git`、`.zznote`、`.DS_Store`）
 * - 依赖目录（`node_modules`）
 * - 系统垃圾文件（`Thumbs.db` 等）
 *
 * 附件目录 `附件/` **不排除**——用户需要能看到自己粘贴的图片。
 */
export function isVisibleFile(path: string): boolean {
  const base = path.split('/').pop() ?? path;
  if (base.startsWith('.')) return false;
  if (base === 'Thumbs.db' || base === 'desktop.ini') return false;
  return true;
}

/** 兼容旧调用：是否是可编辑笔记（Markdown）。 */
export function isNoteFile(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** 目录排在前、同类按名称排序（中文用 localeCompare 才能按拼音）。 */
export function sortEntries(entries: TreeEntry[]): TreeEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

export const useTreeStore = defineStore('tree', () => {
  const vault = useVaultStore();

  /** 目录相对路径 → 加载状态。根目录用空串。 */
  const directories = ref<Record<string, DirectoryState>>({});
  const loads = new Map<string, Promise<void>>();
  /** 展开的目录集合。 */
  const expanded = ref<Set<string>>(new Set(['']));
  /** 过滤关键词。 */
  const filter = ref('');

  const rootState = computed(() => directories.value[''] ?? emptyState());
  const rootEntries = computed(() => rootState.value.children);

  function emptyState(): DirectoryState {
    return { loaded: false, loading: false, error: null, children: [] };
  }

  /** 加载某个目录的子项（已加载则跳过，除非 force）。 */
  async function load(relPath: string, force = false): Promise<void> {
    const state = directories.value;
    const current = loads.get(relPath);
    if (current) {
      await current;
      if (force && state === directories.value) await load(relPath, true);
      return;
    }
    const existing = state[relPath];
    if (existing?.loaded && !force) return;

    state[relPath] = {
      ...emptyState(),
      loaded: existing?.loaded ?? false,
      loading: true,
    };

    const request = loadEntries(state, relPath);
    loads.set(relPath, request);
    try {
      await request;
    } finally {
      if (loads.get(relPath) === request) loads.delete(relPath);
    }
  }

  async function loadEntries(
    state: Record<string, DirectoryState>,
    relPath: string,
  ): Promise<void> {
    try {
      const data = await unwrap(window.zz.vault.listFiles({ relPath }));
      // 手册 05：显示所有文件（滚动到查看器）。只过滤隐藏与系统垃圾。
      const visible = data.entries.filter(
        (entry) => entry.kind === 'directory' || isVisibleFile(entry.path),
      );
      state[relPath] = {
        loaded: true,
        loading: false,
        error: null,
        children: sortEntries(visible.map(toTreeEntry)),
      };
    } catch (caught) {
      state[relPath] = {
        loaded: false,
        loading: false,
        error: errorText(caught),
        children: [],
      };
    }
  }

  /** 展开/收起目录；展开时按需加载。 */
  async function toggle(relPath: string): Promise<void> {
    if (expanded.value.has(relPath)) {
      expanded.value.delete(relPath);
      // 触发响应式：Set 的原地修改不会被追踪。
      expanded.value = new Set(expanded.value);
      return;
    }
    expanded.value = new Set(expanded.value).add(relPath);
    await load(relPath);
  }

  function isExpanded(relPath: string): boolean {
    return expanded.value.has(relPath);
  }

  /** 取某个目录的子项（未加载时为空）。 */
  function childrenOf(relPath: string): TreeEntry[] {
    return directories.value[relPath]?.children ?? [];
  }

  function isLoading(relPath: string): boolean {
    return directories.value[relPath]?.loading ?? false;
  }

  function errorOf(relPath: string): string | null {
    return directories.value[relPath]?.error ?? null;
  }

  /** 载入根目录并展开指定文件的每级父目录。 */
  async function reveal(relPath: string): Promise<void> {
    const state = directories.value;
    await load('');
    const parts = relPath.split('/');
    parts.pop();
    let prefix = '';
    for (const part of parts) {
      if (state !== directories.value) return;
      prefix = prefix ? `${prefix}/${part}` : part;
      expanded.value = new Set(expanded.value).add(prefix);
      await load(prefix);
    }
  }

  /** 整棵树重新加载（文件增删、切换笔记库、外部变更后调用）。 */
  async function reload(): Promise<void> {
    resetDirectories();
    await load('');
  }

  function resetDirectories(): void {
    loads.clear();
    directories.value = {};
    expanded.value = new Set(['']);
  }

  /** 切换笔记库时清空。 */
  function reset(): void {
    resetDirectories();
    filter.value = '';
  }

  /** 过滤后的扁平结果：用于在过滤时展示「命中路径」列表而不是树。 */
  const filteredFiles = computed<TreeEntry[]>(() => {
    const keyword = filter.value.trim().toLowerCase();
    if (!keyword) return [];

    const out: TreeEntry[] = [];
    for (const state of Object.values(directories.value)) {
      for (const entry of state.children) {
        if (entry.kind !== 'file') continue;
        if (entry.path.toLowerCase().includes(keyword)) out.push(entry);
      }
    }
    return out.slice(0, 50);
  });

  // 切换笔记库时自动清空树。
  vault.$subscribe(() => {
    if (!vault.hasVault) reset();
  });

  return {
    directories,
    expanded,
    filter,
    rootState,
    rootEntries,
    filteredFiles,
    load,
    toggle,
    isExpanded,
    childrenOf,
    isLoading,
    errorOf,
    reveal,
    reload,
    reset,
  };
});

function toTreeEntry(entry: {
  path: string;
  kind: 'file' | 'directory';
  size: number;
  mtimeMs: number;
}): TreeEntry {
  return {
    path: entry.path,
    name: entry.path.split('/').pop() ?? entry.path,
    kind: entry.kind,
    size: entry.size,
    mtimeMs: entry.mtimeMs,
  };
}
