/**
 * 应用级状态（UI-01）。
 *
 * 只放「界面状态」，不放业务数据：
 * - 业务数据（文件、笔记内容）由主进程通过 `window.zz` 提供，不在前端缓存；
 * - 这里只存布局开关、主题、当前笔记库 id 这类跨组件共享的界面偏好。
 */

import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';

export type ThemeMode = 'light' | 'dark' | 'system';
/** 编辑器视图模式（ED-02）。 */
export type EditorMode = 'wysiwyg' | 'source' | 'split';

const STORAGE_KEY = 'zznote.ui';

interface PersistedUi {
  theme?: ThemeMode;
  editorMode?: EditorMode;
  sidebarVisible?: boolean;
  panelVisible?: boolean;
  sidebarWidth?: number;
}

/** 读取本地偏好；解析失败时用默认值，不让坏数据阻塞启动。 */
function loadPersisted(): PersistedUi {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as PersistedUi;
  } catch {
    return {};
  }
}

/** 系统当前是否深色。 */
function systemPrefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export const useUiStore = defineStore('ui', () => {
  const persisted = loadPersisted();

  const theme = ref<ThemeMode>(persisted.theme ?? 'system');
  const editorMode = ref<EditorMode>(persisted.editorMode ?? 'wysiwyg');
  const sidebarVisible = ref(persisted.sidebarVisible ?? true);
  const panelVisible = ref(persisted.panelVisible ?? false);
  const sidebarWidth = ref(clampWidth(persisted.sidebarWidth ?? 260));

  /** 系统深色偏好，跟随变化。 */
  const systemDark = ref(systemPrefersDark());

  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      systemDark.value = event.matches;
    };
    // Safari/旧 Chromium 只有 addListener，两个都挂上不冲突。
    query.addEventListener?.('change', onChange);
  }

  /** 实际生效的明暗。 */
  const resolvedTheme = computed<'light' | 'dark'>(() =>
    theme.value === 'system' ? (systemDark.value ? 'dark' : 'light') : theme.value,
  );

  /** 把主题写到根元素，CSS token 立即生效。 */
  function applyTheme(): void {
    document.documentElement.dataset.theme = resolvedTheme.value;
  }

  // 任一偏好变化都落盘，并同步 DOM。
  watch(
    [theme, editorMode, sidebarVisible, panelVisible, sidebarWidth],
    () => {
      applyTheme();
      const payload: PersistedUi = {
        theme: theme.value,
        editorMode: editorMode.value,
        sidebarVisible: sidebarVisible.value,
        panelVisible: panelVisible.value,
        sidebarWidth: sidebarWidth.value,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    },
    { immediate: true },
  );

  watch(resolvedTheme, applyTheme);

  function setTheme(value: ThemeMode): void {
    theme.value = value;
  }

  function toggleSidebar(): void {
    sidebarVisible.value = !sidebarVisible.value;
  }

  function togglePanel(): void {
    panelVisible.value = !panelVisible.value;
  }

  function setSidebarWidth(value: number): void {
    sidebarWidth.value = clampWidth(value);
  }

  return {
    theme,
    editorMode,
    resolvedTheme,
    sidebarVisible,
    panelVisible,
    sidebarWidth,
    setTheme,
    toggleSidebar,
    togglePanel,
    setSidebarWidth,
  };
});

/** 侧栏宽度限制在 180–400，避免拖到看不见。 */
function clampWidth(value: number): number {
  if (!Number.isFinite(value)) return 260;
  return Math.min(400, Math.max(180, Math.round(value)));
}
