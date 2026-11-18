/**
 * 判定服务的「测试连接」状态（AI-14）。
 *
 * 从 `SettingsAi.vue` 抽出：组件已贴近 300 行上限，而这块状态（进行中、结果、
 * 按服务 id 分别记）自成一体。
 *
 * 结果按服务 id 记，而不是只存「最近一次」：列表里有多个服务时，
 * 点 A 的测试后再点 B，A 的结果不该被抹掉或显示到 B 上。
 */

import { ref } from 'vue';

import { unwrap, errorText } from '../lib/ipc';

export interface ProviderTestState {
  ok: boolean;
  message: string;
  ms: number;
}

export function useProviderTest() {
  const results = ref<Record<string, ProviderTestState>>({});
  const testing = ref<string | null>(null);

  async function run(id: string, failedText: string): Promise<void> {
    if (testing.value !== null) return;
    testing.value = id;
    try {
      const outcome = await unwrap(window.zz.ai.testProvider({ id }));
      results.value = { ...results.value, [id]: outcome };
    } catch (caught) {
      results.value = {
        ...results.value,
        [id]: { ok: false, message: `${failedText}：${errorText(caught)}`, ms: 0 },
      };
    } finally {
      testing.value = null;
    }
  }

  /** 服务被编辑、保存或删除后，旧的测试结果不再可信。 */
  function forget(id: string): void {
    if (!(id in results.value)) return;
    const next = { ...results.value };
    delete next[id];
    results.value = next;
  }

  return { results, testing, run, forget };
}
