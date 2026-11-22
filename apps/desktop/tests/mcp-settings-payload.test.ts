/**
 * 设置页发给 IPC 的载荷必须能结构化克隆（MCP-05）。
 *
 * 首版把 Vue 的响应式数组直接交给 `saveSettings`，真实 Electron 里抛
 * `An object could not be cloned`：勾选与添加目录都静默失败，单测和类型检查都看不出来。
 * `structuredClone` 与 Electron 的 IPC 用同一套规则（UI-04 的 ipc-payload.test.ts 同一做法）。
 */

import { reactive, ref } from 'vue';
import { describe, expect, it } from 'vitest';

describe('响应式数组与结构化克隆', () => {
  it('Vue 的响应式数组不能直接克隆（这就是首版的故障）', () => {
    const exclude = ref<string[]>(['私密']);
    expect(() => structuredClone({ exclude: exclude.value })).toThrow();
    expect(() => structuredClone(reactive({ exclude: ['a'] }))).toThrow();
  });

  it('展开成普通数组之后可以克隆，内容不变', () => {
    const exclude = ref<string[]>(['私密', 'a/b']);
    const payload = { allowWrite: true, exclude: [...exclude.value] };
    expect(structuredClone(payload)).toEqual({ allowWrite: true, exclude: ['私密', 'a/b'] });
  });
});

describe('SettingsMcp 组件源码', () => {
  it('saveSettings 的 exclude 用展开拷贝，不直接传响应式数组', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(
      new URL('../src/renderer/components/SettingsMcp.vue', import.meta.url),
      'utf8',
    );
    expect(source).toContain('exclude: [...exclude.value]');
    expect(source).not.toMatch(/saveSettings\(\{[^}]*exclude: exclude\.value\b/);
  });
});
