/**
 * 分栏模式的双向同步（UI-04）。
 *
 * 背景：分栏要求「左源码、右预览」，改任一侧另一侧都要立刻跟上。
 * 原来的实现只在切模式时单向刷一次，分栏下改 Markdown 预览纹丝不动。
 *
 * 抽成 composable 而不是留在 NoteEditor 里，有两个原因：
 * - NoteEditor 已经接近 300 行上限（规则 15）；
 * - 这里的**回环**和**光标跳动**是两个很容易被后来者改坏的细节，
 *   集中在一处并写清原因，比散在组件里安全。
 */

import { onBeforeUnmount, watch, type Ref } from 'vue';

export interface SplitSyncOptions {
  /** Markdown 原文。 */
  content: Ref<string>;
  /** 当前视图模式。 */
  mode: Ref<'wysiwyg' | 'source' | 'split'>;
  /** 用 content 重建编辑器文档。 */
  rebuild: () => void;
  /** 从编辑器拉回 Markdown（切出 wysiwyg 时用）。 */
  pullFromEditor: () => void;
}

export interface SplitSyncApi {
  /**
   * 标记「下一次 content 变化来自编辑器」。
   *
   * 编辑器 emit update 后调用，避免 watcher 把它当成源码输入又去重建文档
   * ——那会把光标弹回文首，表现为「打字时闪一下」。
   */
  markEditorOrigin: () => void;
}

/** 防抖时长：太短会在连续输入时反复重建，太长用户觉得预览「跟不上」。 */
const DEBOUNCE_MS = 200;

export function useSplitSync(options: SplitSyncOptions): SplitSyncApi {
  const { content, mode, rebuild, pullFromEditor } = options;

  let fromEditor = false;
  let timer: number | undefined;

  function markEditorOrigin(): void {
    fromEditor = true;
  }

  function flush(): void {
    // 重建期间编辑器会 emit update，标成「来自编辑器」避免回环。
    markEditorOrigin();
    rebuild();
  }

  watch(content, () => {
    if (fromEditor) {
      // 只消费一次：下一次 content 变化才是真的「源码输入」。
      fromEditor = false;
      return;
    }
    // 只有分栏需要实时预览；源码模式没有预览可更新。
    if (mode.value !== 'split') return;

    window.clearTimeout(timer);
    timer = window.setTimeout(flush, DEBOUNCE_MS);
  });

  // 切模式时清一次：切走瞬间残留的定时器会把旧内容推回去。
  watch(mode, (next, previous) => {
    window.clearTimeout(timer);
    if (next === previous) return;
    if (previous === 'wysiwyg') pullFromEditor();
    else rebuild();
  });

  onBeforeUnmount(() => {
    window.clearTimeout(timer);
  });

  return { markEditorOrigin };
}
