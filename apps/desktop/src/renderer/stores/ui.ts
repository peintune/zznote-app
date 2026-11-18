/**
 * 应用级状态（UI-01）。
 *
 * 只放「界面状态」，不放业务数据：
 * - 业务数据（文件、笔记内容）由主进程通过 `window.zz` 提供，不在前端缓存；
 * - 这里只存布局开关、主题、当前笔记库 id 这类跨组件共享的界面偏好。
 */

import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, watch } from 'vue';
import { COLOR_THEMES, readAppearance, type ColorTheme, type ThemeMode } from '../lib/color-themes';

export type { ThemeMode } from '../lib/color-themes';
/** 编辑器视图模式（ED-02）。 */
export type EditorMode = 'wysiwyg' | 'source' | 'split';

const STORAGE_KEY = 'zznote.ui';
export const DEFAULT_ASK_WIDTH = 380;
const MIN_ASK_WIDTH = 320;
const MAX_ASK_WIDTH = 640;

interface PersistedUi {
  theme?: ThemeMode;
  colorTheme?: ColorTheme;
  editorMode?: EditorMode;
  sidebarVisible?: boolean;
  panelVisible?: boolean;
  sidebarWidth?: number;
  askVisible?: boolean;
  askWidth?: number;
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

  const appearance = readAppearance(persisted);
  const theme = ref<ThemeMode>(appearance.theme);
  const colorTheme = ref<ColorTheme>(appearance.colorTheme);
  const editorMode = ref<EditorMode>(persisted.editorMode ?? 'wysiwyg');
  const sidebarVisible = ref(persisted.sidebarVisible ?? true);
  const panelVisible = ref(persisted.panelVisible ?? false);
  const sidebarWidth = ref(clampWidth(persisted.sidebarWidth ?? 260));

  const askVisible = ref(persisted.askVisible === true);
  const askWidth = ref(clampAskWidth(persisted.askWidth ?? DEFAULT_ASK_WIDTH));
  const viewportWidth = ref(window.innerWidth);
  const askWidthLimit = computed(() =>
    Math.min(MAX_ASK_WIDTH, Math.floor(viewportWidth.value / 2)),
  );
  const renderedAskWidth = computed(() => Math.min(askWidth.value, askWidthLimit.value));

  function updateViewport(): void {
    viewportWidth.value = window.innerWidth;
  }

  window.addEventListener('resize', updateViewport);
  onScopeDispose(() => window.removeEventListener('resize', updateViewport));

  /** 系统深色偏好，跟随变化。 */
  const systemDark = ref(systemPrefersDark());

  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      systemDark.value = event.matches;
    };
    // Safari/旧 Chromium 只有 addListener，两个都挂上不冲突。
    query.addEventListener?.('change', onChange);
    onScopeDispose(() => query.removeEventListener?.('change', onChange));
  }

  /** 实际生效的明暗。 */
  const resolvedTheme = computed<'light' | 'dark'>(() =>
    theme.value === 'system' ? (systemDark.value ? 'dark' : 'light') : theme.value,
  );

  /** 把主题写到根元素，CSS token 立即生效。 */
  function applyTheme(): void {
    document.documentElement.dataset.theme = resolvedTheme.value;
    document.documentElement.dataset.colorTheme = colorTheme.value;
  }

  // 任一偏好变化都落盘，并同步 DOM。
  watch(
    [
      theme,
      colorTheme,
      editorMode,
      sidebarVisible,
      panelVisible,
      sidebarWidth,
      askVisible,
      askWidth,
    ],
    () => {
      applyTheme();
      const payload: PersistedUi = {
        theme: theme.value,
        colorTheme: colorTheme.value,
        editorMode: editorMode.value,
        sidebarVisible: sidebarVisible.value,
        panelVisible: panelVisible.value,
        sidebarWidth: sidebarWidth.value,
        askVisible: askVisible.value,
        askWidth: askWidth.value,
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // 存储受限时仍保留本次内存偏好，不让外观设置阻止工作台启动。
      }
    },
    { immediate: true },
  );

  watch(resolvedTheme, applyTheme);

  function setTheme(value: ThemeMode): void {
    theme.value = value;
  }

  function setColorTheme(value: ColorTheme): void {
    const choice = COLOR_THEMES.find((item) => item.id === value);
    if (!choice) return;
    colorTheme.value = choice.id;
    theme.value = choice.mode;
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

  function setAskWidth(value: number): void {
    askWidth.value = clampAskWidth(Math.min(value, askWidthLimit.value));
  }

  return {
    theme,
    colorTheme,
    editorMode,
    resolvedTheme,
    sidebarVisible,
    panelVisible,
    sidebarWidth,
    askVisible,
    askWidth,
    askWidthLimit,
    renderedAskWidth,
    viewportWidth,
    setTheme,
    setColorTheme,
    toggleSidebar,
    togglePanel,
    setSidebarWidth,
    setAskWidth,
  };
});

/** 侧栏宽度限制在 180–400，避免拖到看不见。 */
function clampWidth(value: number): number {
  if (!Number.isFinite(value)) return 260;
  return Math.min(400, Math.max(180, Math.round(value)));
}

function clampAskWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ASK_WIDTH;
  return Math.min(MAX_ASK_WIDTH, Math.max(MIN_ASK_WIDTH, Math.round(value)));
}
