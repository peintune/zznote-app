/**
 * 笔记库与标签页状态（UI-01）。
 *
 * 设计要点：
 * - 笔记库列表与当前库来自主进程（CORE-01 的注册表是唯一真相），前端不自己维护副本；
 * - 标签页是纯界面状态：记录打开了哪些相对路径、哪个在前台；
 * - 不缓存文件内容——笔记正文由编辑区按需通过 `vault.readFile` 取，避免两份真相。
 */

import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';

import { errorText, unwrap } from '../lib/ipc';
import { clearSession, loadSession, saveSession } from '../lib/session';

/** 与 shared 的 VaultState 对齐（不 import 以免把 zod 打进 renderer）。 */
export interface VaultState {
  id: string;
  name: string;
  root: string;
  active: boolean;
}

export interface Tab {
  /** 笔记库内相对路径，作为标签唯一键。 */
  relPath: string;
  /** 显示名（文件名去掉扩展名）。 */
  title: string;
  /** 是否有未保存改动。 */
  dirty: boolean;
}

/** 从相对路径取出显示名。 */
export function titleFromPath(relPath: string): string {
  const base = relPath.split('/').pop() ?? relPath;
  return base.replace(/\.(md|markdown)$/i, '');
}

export const useVaultStore = defineStore('vault', () => {
  const vaults = ref<VaultState[]>([]);
  const currentId = ref<string | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);

  const tabs = ref<Tab[]>([]);
  const activePath = ref<string | null>(null);

  const current = computed(
    () => vaults.value.find((vault) => vault.id === currentId.value) ?? null,
  );
  const activeTab = computed(
    () => tabs.value.find((tab) => tab.relPath === activePath.value) ?? null,
  );
  const hasVault = computed(() => current.value !== null);
  const anyDirty = computed(() => tabs.value.some((tab) => tab.dirty));

  /** 刷新笔记库列表（启动时与增删后调用）。 */
  async function refresh(): Promise<void> {
    loading.value = true;
    error.value = null;
    try {
      const data = await unwrap(window.zz.vault.list({}));
      vaults.value = data.vaults;
      const active = data.vaults.find((vault) => vault.active);
      if (active) currentId.value = active.id;
      else if (currentId.value && !data.vaults.some((v) => v.id === currentId.value)) {
        currentId.value = null;
      }
    } catch (caught) {
      error.value = errorText(caught);
    } finally {
      loading.value = false;
    }
  }

  /**
   * 恢复上次会话（UI-06）。
   *
   * `refresh()` 之后调用。要点：
   * - **校验存在性**：笔记可能被删除或改名，直接打开不存在的路径会让编辑器
   *   报 `ZZ_FILE_NOT_FOUND`。这里逐个 `stat`，失效的静默丢弃；
   * - **不阻塞启动**：并发校验，失败的跳过，最终没有可用标签就保持空态；
   * - 只在启动时调用一次，之后由 `watch` 负责写回。
   */
  async function restoreSession(): Promise<number> {
    const id = currentId.value;
    if (!id) return 0;

    const saved = loadSession(id);
    if (saved.tabs.length === 0) return 0;

    // 并发校验：一个路径一次 stat 太重，用父目录列表批量比对。
    const exists = await existingPaths(saved.tabs);
    const valid = saved.tabs.filter((path) => exists.has(path));
    if (valid.length === 0) return 0;

    tabs.value = valid.map((relPath) => ({
      relPath,
      title: titleFromPath(relPath),
      dirty: false,
    }));
    // 激活项若已失效，退回第一个可用标签。
    activePath.value = saved.active && valid.includes(saved.active) ? saved.active : valid[0]!;
    return valid.length;
  }

  /**
   * 批量判断哪些路径还在。
   *
   * 按父目录分组调用 `listFiles`（一次列一个目录），比逐个 `stat` 少很多往返；
   * 顶层文件的分组键是空串，主进程接受 `relPath: undefined`。
   */
  async function existingPaths(paths: string[]): Promise<Set<string>> {
    const byDir = new Map<string, string[]>();
    for (const path of paths) {
      const slash = path.lastIndexOf('/');
      const dir = slash < 0 ? '' : path.slice(0, slash);
      const list = byDir.get(dir);
      if (list) list.push(path);
      else byDir.set(dir, [path]);
    }

    const found = new Set<string>();
    await Promise.all(
      [...byDir.entries()].map(async ([dir, group]) => {
        try {
          const data = await unwrap(window.zz.vault.listFiles({ relPath: dir || undefined }));
          const present = new Set(data.entries.filter((e) => e.kind === 'file').map((e) => e.path));
          for (const path of group) if (present.has(path)) found.add(path);
        } catch {
          // 目录不存在（整批被删）就整组丢弃，不报错。
        }
      }),
    );
    return found;
  }

  // 标签变化即写回（UI-06）。`dirty` 不进会话——重启后未保存的改动本来就丢了，
  // 存下来只会让标签显示一个永远点不掉的「未保存」圆点。
  watch(
    [tabs, activePath],
    () => {
      const id = currentId.value;
      if (!id) return;
      saveSession(
        id,
        tabs.value.map((tab) => tab.relPath),
        activePath.value,
      );
    },
    { deep: true },
  );

  /** 打开一个已有目录作为笔记库，并切到它。 */
  async function open(root: string): Promise<boolean> {
    return runVaultAction(async () => {
      const state = await unwrap(window.zz.vault.open({ root }));
      // 顺序：先切 currentId，再清标签。否则清标签触发的 watch 会把
      // 「空标签」写进旧库的会话（见 use() 的注释）。
      currentId.value = state.id;
      clearTabs();
      await refresh();
      // 打开一个目录可能只是想看看；恢复它上次的标签（如果有）。
      await restoreSession();
      return true;
    });
  }

  /** 新建笔记库。 */
  async function create(root: string, name?: string): Promise<boolean> {
    return runVaultAction(async () => {
      const state = await unwrap(window.zz.vault.create({ root, name }));
      currentId.value = state.id;
      clearTabs();
      // 新建的库不该带任何历史会话。
      clearSession(state.id);
      await refresh();
      return true;
    });
  }

  /** 切换到另一个已注册的笔记库。 */
  async function use(id: string): Promise<boolean> {
    if (id === currentId.value) return true;
    return runVaultAction(async () => {
      await unwrap(window.zz.vault.use({ id }));
      // 切换库意味着标签页全部失效：不同库的同名路径不能混用。
      //
      // 顺序很关键：先写 `currentId` 再 `clearTabs`。反过来的话，`clearTabs`
      // 触发的 watch 会用**旧库 id** 把「空标签」写进旧库的会话，
      // 等于把刚关掉的那个库的记录抹掉了。
      currentId.value = id;
      clearTabs();
      await refresh();
      // 切过去之后恢复那个库自己的会话。
      await restoreSession();
      return true;
    });
  }

  /** 关闭笔记库（不删磁盘文件，只从注册表移除）。 */
  async function close(id: string): Promise<boolean> {
    return runVaultAction(async () => {
      await unwrap(window.zz.vault.close({ id }));
      // 注册表里已经没有这个库了，会话记录也该清掉，否则下次重开会带着
      // 一堆早已失效的路径。
      clearSession(id);
      if (currentId.value === id) clearTabs();
      await refresh();
      return true;
    });
  }

  /** 统一包一层 loading / error，避免每个方法都重复。 */
  async function runVaultAction(action: () => Promise<boolean>): Promise<boolean> {
    loading.value = true;
    error.value = null;
    try {
      return await action();
    } catch (caught) {
      error.value = errorText(caught);
      return false;
    } finally {
      loading.value = false;
    }
  }

  // ---- 标签页 ----

  /** 打开笔记：已在标签里就激活，否则新增（旧版 NoteView 的逻辑，手册 13 复用映射）。 */
  function openTab(relPath: string): void {
    const existing = tabs.value.find((tab) => tab.relPath === relPath);
    if (existing) {
      activePath.value = relPath;
      return;
    }
    tabs.value.push({ relPath, title: titleFromPath(relPath), dirty: false });
    activePath.value = relPath;
  }

  /** 关闭标签，优先激活右侧邻居。 */
  function closeTab(relPath: string): void {
    closeTabs([relPath]);
  }

  function closeTabs(relPaths: readonly string[], preferred?: string): void {
    const closing = new Set(relPaths);
    const previous = tabs.value;
    tabs.value = previous.filter((tab) => !closing.has(tab.relPath));
    if (activePath.value === null || !closing.has(activePath.value)) return;
    const index = previous.findIndex((tab) => tab.relPath === activePath.value);
    const next =
      tabs.value.find((tab) => tab.relPath === preferred) ??
      previous.slice(index + 1).find((tab) => !closing.has(tab.relPath)) ??
      tabs.value.at(-1);
    activePath.value = next?.relPath ?? null;
  }

  /** 重命名后同步标签（CORE-02 会用到）。 */
  function renameTab(from: string, to: string): void {
    const tab = tabs.value.find((item) => item.relPath === from);
    if (!tab) return;
    tab.relPath = to;
    tab.title = titleFromPath(to);
    if (activePath.value === from) activePath.value = to;
  }

  function setDirty(relPath: string, dirty: boolean): void {
    const tab = tabs.value.find((item) => item.relPath === relPath);
    if (tab) tab.dirty = dirty;
  }

  function clearTabs(): void {
    tabs.value = [];
    activePath.value = null;
  }

  return {
    vaults,
    currentId,
    current,
    hasVault,
    loading,
    error,
    tabs,
    activePath,
    activeTab,
    anyDirty,
    refresh,
    restoreSession,
    open,
    create,
    use,
    close,
    openTab,
    closeTab,
    closeTabs,
    renameTab,
    setDirty,
    clearTabs,
  };
});
