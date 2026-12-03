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
  | { kind: 'close-tabs'; relPaths: string[]; preferred?: string }
  | { kind: 'switch-note'; relPath: string }
  | { kind: 'create-note'; dir: string };

interface PendingConfirmation {
  action: PendingAction;
  dirtyPath: string;
  fileName: string;
  title: string;
}

export interface UnsavedGuardOptions {
  /** 执行暂存动作（真正的关闭/切换）。 */
  perform: (action: PendingAction, discardedPath?: string) => void | Promise<void>;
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
  pending: Ref<PendingConfirmation | null>;
  working: Ref<boolean>;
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
  const pending = ref<PendingConfirmation | null>(null);
  const working = ref(false);

  /** 该路径是否真的还有未保存内容。 */
  function isDirty(relPath: string): boolean {
    return vault.tabs.find((tab) => tab.relPath === relPath)?.dirty ?? false;
  }

  function guard(action: PendingAction): boolean {
    if (pending.value) return false;
    const target = vault.activePath;
    if (!target || !isDirty(target)) return true;
    if (action.kind === 'close-tabs' && !action.relPaths.includes(target)) return true;

    pending.value = {
      action,
      dirtyPath: target,
      fileName: target.split('/').pop() ?? target,
      title: action.kind === 'close-tabs' ? t('unsavedCloseTitle') : t('unsavedSwitchTitle'),
    };
    return false;
  }

  function cancel(): void {
    if (!working.value) pending.value = null;
  }

  async function confirm(saveChanges: boolean): Promise<void> {
    const entry = pending.value;
    if (!entry || working.value) return;
    working.value = true;
    try {
      if (saveChanges) {
        await saveActive();
        if (isDirty(entry.dirtyPath)) throw new Error(t('workspaceSaveBeforeClosingFailed'));
      }
      await perform(entry.action, saveChanges ? undefined : entry.dirtyPath);
      pending.value = null;
    } catch (caught) {
      entry.title = errorText(caught);
    } finally {
      working.value = false;
    }
  }

  return {
    pending,
    working,
    guard,
    save: () => confirm(true),
    discard: () => void confirm(false),
    cancel,
  };
}
