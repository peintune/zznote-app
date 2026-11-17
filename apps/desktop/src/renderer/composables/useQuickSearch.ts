/**
 * 快速搜索（RET-01）。
 *
 * 两种模式共用一个面板：
 * - `files`：Cmd+P，按文件名匹配（走 `index.searchNames`，trigram + LIKE 降级）
 * - `full`：Cmd+Shift+F，全文检索（走 `index.search`，BM25 三列加权 + 片段高亮）
 *
 * 为什么共用：两种模式的交互骨架完全一样（输入 → 结果列表 → 键盘上下 → 回车打开），
 * 差异只在数据源与结果渲染，合成一个组件能保证键位一致。
 */

import { computed, ref, watch } from 'vue';

import { errorText, unwrap } from '../lib/ipc';

export type SearchMode = 'files' | 'full';

/** 文件名模式的结果项。 */
export interface FileItem {
  path: string;
  title: string;
}

/** 全文模式的片段。 */
export interface Snippet {
  text: string;
  ranges: { start: number; end: number }[];
  headingPath: string;
}

/** 全文模式的结果项。 */
export interface FullItem {
  path: string;
  title: string;
  hits: number;
  snippets: Snippet[];
  score: number;
}

export interface SearchState {
  mode: SearchMode;
  query: string;
  loading: boolean;
  error: string | null;
  /** 当前高亮的下标。 */
  cursor: number;
  files: FileItem[];
  full: FullItem[];
  /** 实际展示的条数（供键盘上下移动）。 */
  count: number;
}

/** 搜不到结果的提示文案 key。 */
export const EMPTY_HINT = '未找到匹配';

export function useQuickSearch(openPath: (path: string) => void) {
  const mode = ref<SearchMode>('files');
  const query = ref('');
  const loading = ref(false);
  const error = ref<string | null>(null);
  const cursor = ref(0);
  const files = ref<FileItem[]>([]);
  const full = ref<FullItem[]>([]);

  const count = computed(() => (mode.value === 'files' ? files.value.length : full.value.length));

  /** 打开面板（可用参数指定模式）。 */
  async function open(next: SearchMode = 'files'): Promise<void> {
    mode.value = next;
    query.value = '';
    cursor.value = 0;
    error.value = null;
    files.value = [];
    full.value = [];

    // 文件名模式先列出全部文件，用户可以直接滚动挑选。
    if (next === 'files') {
      try {
        const data = await unwrap(window.zz.index.listPaths({ limit: 500 }));
        files.value = data.files.map((file) => ({ path: file.path, title: file.title }));
      } catch (caught) {
        // 索引未就绪时不该阻塞面板，允许用户继续输入（会走 searchNames 再失败一次）。
        error.value = errorText(caught);
      }
    }
  }

  /** 执行搜索（带 180ms 防抖，避免每次按键都打 worker）。 */
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void run();
    }, 180);
  }

  async function run(): Promise<void> {
    const text = query.value.trim();
    error.value = null;
    cursor.value = 0;

    if (!text) {
      // 清空时回到「列全部文件」的状态。
      if (mode.value === 'files') {
        try {
          const data = await unwrap(window.zz.index.listPaths({ limit: 500 }));
          files.value = data.files.map((file) => ({ path: file.path, title: file.title }));
        } catch (caught) {
          error.value = errorText(caught);
        }
      } else {
        full.value = [];
      }
      return;
    }

    loading.value = true;
    try {
      if (mode.value === 'files') {
        const data = await unwrap(window.zz.index.searchNames({ query: text, limit: 50 }));
        files.value = data.files.map((file) => ({ path: file.path, title: file.title }));
      } else {
        const data = await unwrap(window.zz.index.search({ query: text, limit: 40 }));
        full.value = data.hits;
      }
    } catch (caught) {
      error.value = errorText(caught);
      files.value = [];
      full.value = [];
    } finally {
      loading.value = false;
    }
  }

  watch(query, schedule);

  // 切换模式后重新查一次（同关键词在两种模式下结果不同）。
  watch(mode, () => {
    void run();
  });

  function moveCursor(delta: number): void {
    if (count.value === 0) return;
    cursor.value = (cursor.value + delta + count.value) % count.value;
  }

  /** 回车打开当前项；返回打开的路径。 */
  function confirm(): string | null {
    const path =
      mode.value === 'files'
        ? (files.value[cursor.value]?.path ?? null)
        : (full.value[cursor.value]?.path ?? null);
    if (!path) return null;
    openPath(path);
    return path;
  }

  return {
    mode,
    query,
    loading,
    error,
    cursor,
    files,
    full,
    count,
    open,
    run,
    moveCursor,
    confirm,
  };
}
