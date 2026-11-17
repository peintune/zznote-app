/**
 * 文本类查看器的保存能力（UI-04）。
 *
 * 起因：`TextViewer` 早就 emit `update:content`，但 `FileViewer` 没有监听，
 * 于是 `.txt`/`.js`/`.csv` 在应用里改完**从来没有落盘**——关掉标签就白改了。
 *
 * 这里把「读版本 → 标记脏 → 冲突检测 → 写盘」收成一处，供 FileViewer 复用。
 * 冲突检测复用 `vault.writeFile` 的 `expected`：外部改过就抛
 * `ZZ_EXTERNAL_CONFLICT`，由界面提示，绝不静默覆盖（规则 9）。
 */

import { computed, ref, type ComputedRef, type Ref } from 'vue';

import { errorText, unwrap } from '../lib/ipc';
import { plainVersion } from '../lib/ipc-payload';

type FileVersion = { hash: string; mtimeMs: number; size: number };

export interface ViewerSaveApi {
  /** 当前编辑中的内容（v-model 用）。 */
  draft: Ref<string>;
  /** 是否有未保存改动。 */
  dirty: ComputedRef<boolean>;
  saving: Ref<boolean>;
  error: Ref<string | null>;
  /** 载入文件时同步原始内容与版本。 */
  reset: (content: string, version: FileVersion | null) => void;
  /** 写回磁盘。返回是否成功。 */
  save: (relPath: string) => Promise<boolean>;
}

export function useViewerSave(): ViewerSaveApi {
  const draft = ref('');
  const original = ref('');
  const version = ref<FileVersion | null>(null);
  const saving = ref(false);
  const error = ref<string | null>(null);

  const dirty = computed(() => draft.value !== original.value);

  function reset(content: string, next: FileVersion | null): void {
    draft.value = content;
    original.value = content;
    version.value = next;
    error.value = null;
  }

  async function save(relPath: string): Promise<boolean> {
    if (!dirty.value || saving.value) return false;
    saving.value = true;
    error.value = null;
    try {
      const data = await unwrap(
        window.zz.vault.writeFile({
          relPath,
          content: draft.value,
          // 必须解包：`version` 是 ref，交给 IPC 会 DataCloneError。
          expected: plainVersion(version.value),
        }),
      );
      version.value = data.version;
      original.value = draft.value;
      return true;
    } catch (caught) {
      error.value = errorText(caught);
      return false;
    } finally {
      saving.value = false;
    }
  }

  return { draft, dirty, saving, error, reset, save };
}
