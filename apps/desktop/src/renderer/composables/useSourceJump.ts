/**
 * 源码视图的定位跳转（ED-02 / ED-06）。
 *
 * 从 `NoteEditor` 抽出：四个函数（`revealOffset` / `gotoLine` / `gotoOffset`
 * 与配套的 `applyReplace`）加起来约 50 行，且都属于「把某个坐标翻译成源码视图
 * 里的滚动位置」这一件事，与编辑器的加载/保存无关。
 *
 * 共同模式：WYSIWYG 模式下没有字符偏移的概念（DOM 与 Markdown 不是一一对应），
 * 所以必须先切到源码视图、等它渲染出来再定位。三个函数各自都要处理这个分支，
 * 抽到一处避免漏掉。
 */

import { nextTick, type Ref } from 'vue';

import { useUiStore } from '../stores/ui';

/** `SourceView` 暴露的方法里本模块用到的部分。 */
export interface SourceViewHandle {
  reveal: (offset: number, length?: number) => void;
  offsetOfLine: (line: number) => number;
}

export interface SourceJumpOptions {
  sourceRef: Ref<SourceViewHandle | null>;
  /** 改动 Markdown 原文（查找替换用）。 */
  setContent: (next: string) => void;
  /** 源码改动后重建 WYSIWYG 文档。 */
  rebuild: () => void;
  /** 当前是否在 WYSIWYG 模式。 */
  isWysiwyg: () => boolean;
}

export interface SourceJumpApi {
  /** 滚到字符偏移并选中。 */
  revealOffset: (offset: number, length?: number) => void;
  /** 跳到某个标题所在行（大纲用）。 */
  gotoLine: (line: number) => void;
  /** 按字符偏移定位（ED-06 的模板 `{{cursor}}` 用）。 */
  gotoOffset: (offset: number) => void;
  /** 应用查找替换的结果。 */
  applyReplace: (next: string) => void;
}

export function useSourceJump(options: SourceJumpOptions): SourceJumpApi {
  const { sourceRef, setContent, rebuild, isWysiwyg } = options;
  const ui = useUiStore();

  /**
   * 拿到源码视图；没有就先切模式并等一帧。
   *
   * 返回 `null` 表示「已经安排了切换，本次调用到此为止」——调用方应直接 return，
   * 重试由 `nextTick` 里的递归调用完成。
   */
  function withSource(run: (view: SourceViewHandle) => void): boolean {
    const view = sourceRef.value;
    if (view) {
      run(view);
      return true;
    }
    ui.editorMode = 'source';
    return false;
  }

  function revealOffset(offset: number, length = 0): void {
    const done = withSource((view) => view.reveal(offset, length));
    if (!done) void nextTick(() => revealOffset(offset, length));
  }

  function gotoLine(line: number): void {
    const done = withSource((view) => view.reveal(view.offsetOfLine(line)));
    if (!done) void nextTick(() => gotoLine(line));
  }

  function gotoOffset(offset: number): void {
    const done = withSource((view) => view.reveal(offset));
    if (!done) void nextTick(() => gotoOffset(offset));
  }

  function applyReplace(next: string): void {
    setContent(next);
    // WYSIWYG 下没有源码视图在监听 content，必须手动重建。
    if (!isWysiwyg()) rebuild();
  }

  return { revealOffset, gotoLine, gotoOffset, applyReplace };
}
