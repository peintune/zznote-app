/**
 * 未保存改动的拦截（UI-07）。
 *
 * 背景：`closeTab` 与「切换笔记」都是同步的，而「保存」是异步的。
 * 直接在最底层做拦截会强迫所有调用方都变成 async，改动面太大。
 *
 * 做法：把「用户想做的事」暂存成 `pending`，弹确认框；用户选择后再执行。
 * 这样调用方仍然是同步的（`await guard(...)` 只多一个 await），
 * 而决策逻辑集中在一处。
 *
 * **不做「自动保存」。** 自动保存看起来更省事，但会带来两个新问题：
 * 一是用户失去了「试写几行再放弃」的自由；二是外部冲突时自动保存意味着
 * 必须要么覆盖别人、要么丢弃自己的，两个都不是好答案。让用户选更诚实。
 */

import { ref, type Ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText } from '../lib/ipc';
import { useVaultStore } from '../stores/vault';

/** 用户想做的动作，等确认后执行。 */
export type PendingAction =
  { kind: 'close-tab'; relPath: string } | { kind: 'switch-note'; relPath: string };

export interface UnsavedGuardOptions {
  /** 执行暂存动作（真正的关闭/切换）。 */
  perform: (action: PendingAction) => void | Promise<void>;
  /**
   * 保存当前笔记。
   *
   * 必须由调用方提供：只有 `NoteEditor` 知道怎么把 WYSIWYG 内容序列化回
   * Markdown（保真会话 `bridge.toMarkdown()`），store 层拿不到这些。
   * 抛异常表示保存失败，此时**不能继续关闭**。
   */
  saveActive: () => Promise<void>;
}

export interface UnsavedGuardApi {
  /** 待确认的动作；`null` 表示没有弹框。 */
  pending: Ref<{ action: PendingAction; fileName: string; title: string } | null>;
  /**
   * 检查并可能拦截。
   *
   * 返回 `true` 表示「可以立刻继续」（没有未保存内容）；
   * 返回 `false` 表示已弹框，调用方应**停止当前动作**，等用户决定。
   */
  guard: (action: PendingAction) => boolean;
  /** 用户选择保存。 */
  save: () => Promise<void>;
  /** 用户选择不保存。 */
  discard: () => void;
  /** 用户选择取消。 */
  cancel: () => void;
}

export function useUnsavedGuard(options: UnsavedGuardOptions): UnsavedGuardApi {
  const { perform, saveActive } = options;
  const vault = useVaultStore();
  const pending = ref<{ action: PendingAction; fileName: string; title: string } | null>(null);

  /**
   * 要检查「是否未保存」的那个路径。
   *
   * 这里有个容易搞错的地方：两种动作检查的**不是同一个路径**。
   * - `close-tab`：检查要关掉的那个标签（`action.relPath`）；
   * - `switch-note`：检查**当前正在编辑**的那篇（`vault.activePath`），
   *   `action.relPath` 是**目标**笔记——它当然没有未保存改动，
   *   用它去查会永远返回「干净」，拦截形同虚设。
   */
  function dirtyTarget(action: PendingAction): string | null {
    return action.kind === 'close-tab' ? action.relPath : vault.activePath;
  }

  /** 该路径是否真的还有未保存内容。 */
  function isDirty(relPath: string | null): boolean {
    if (!relPath) return false;
    return vault.tabs.find((tab) => tab.relPath === relPath)?.dirty ?? false;
  }

  function guard(action: PendingAction): boolean {
    const target = dirtyTarget(action);
    if (!isDirty(target)) return true;

    // 文件名取自「有改动的那个」，不是目标笔记——用户要确认的是「我在改的
    // 这篇还有内容没保存」。
    const name = (target ?? '').split('/').pop() ?? target ?? '';
    pending.value = {
      action,
      fileName: name,
      title: action.kind === 'close-tab' ? t('unsavedCloseTitle') : t('unsavedSwitchTitle'),
    };
    return false;
  }

  function cancel(): void {
    pending.value = null;
  }

  /** 执行暂存动作并关框。 */
  async function proceed(): Promise<void> {
    const entry = pending.value;
    pending.value = null;
    if (entry) await perform(entry.action);
  }

  async function save(): Promise<void> {
    const entry = pending.value;
    if (!entry) return;
    // 保存失败时**不继续**：宁可停在原处让用户看到错误，也不能在保存失败的
    // 情况下关掉标签——那等于无声丢内容。
    try {
      await saveActive();
      await proceed();
    } catch (caught) {
      // 保留弹框，把错误显示在标题上，用户可再试或改为「不保存」。
      if (pending.value) pending.value.title = errorText(caught);
    }
  }

  function discard(): void {
    void proceed();
  }

  return { pending, guard, save, discard, cancel };
}
