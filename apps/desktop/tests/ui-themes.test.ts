import { createPinia, setActivePinia } from 'pinia';
import { effectScope, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COLOR_THEMES, readAppearance } from '../src/renderer/lib/color-themes';
import { useUiStore } from '../src/renderer/stores/ui';

const scopes: ReturnType<typeof effectScope>[] = [];
let saved: string | null;
beforeEach(() => {
  saved = null;
  vi.stubGlobal('localStorage', {
    getItem: () => saved,
    setItem: (_key: string, value: string) => (saved = value),
  });
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  vi.stubGlobal('window', {
    innerWidth: 1280,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
  setActivePinia(createPinia());
});
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.unstubAllGlobals();
});
function store() {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useUiStore())!;
}

describe('五主题偏好', () => {
  it('本地存储读写被禁用时仍能挂载并在内存中切换主题', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    const ui = store();
    ui.setColorTheme('lilac');
    await nextTick();
    expect(ui.colorTheme).toBe('lilac');
    expect(document.documentElement.dataset.colorTheme).toBe('lilac');
  });

  it('写入配额耗尽时保留已读偏好，新的选择仍能即时生效', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ colorTheme: 'graphite', theme: 'dark' }),
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    const ui = store();
    expect(ui.colorTheme).toBe('graphite');
    ui.setColorTheme('celadon');
    await nextTick();
    expect(document.documentElement.dataset).toMatchObject({
      colorTheme: 'celadon',
      theme: 'light',
    });
  });
  it('默认石墨琥珀深色，非法值回退且不注入任意 CSS 属性', () => {
    expect(readAppearance(null)).toEqual({ colorTheme: 'graphite', theme: 'dark' });
    expect(readAppearance({ colorTheme: 'unknown', theme: 'invalid' })).toEqual({
      colorTheme: 'graphite',
      theme: 'dark',
    });
    expect(readAppearance({ colorTheme: {}, theme: null })).toEqual({
      colorTheme: 'graphite',
      theme: 'dark',
    });
    const ui = store();
    expect(ui.colorTheme).toBe('graphite');
    expect(document.documentElement.dataset).toMatchObject({
      colorTheme: 'graphite',
      theme: 'dark',
    });
  });

  it('保留旧版明确选择的明暗模式，颜色默认石墨琥珀', () => {
    saved = JSON.stringify({ theme: 'light', sidebarWidth: 300 });
    const ui = store();
    expect(ui.theme).toBe('light');
    expect(ui.colorTheme).toBe('graphite');
    expect(ui.sidebarWidth).toBe(300);
  });

  it('配色缺少明暗偏好时应用该配色的推荐模式', () => {
    expect(readAppearance({ colorTheme: 'celadon' })).toEqual({
      colorTheme: 'celadon',
      theme: 'light',
    });
  });

  it('五套主题即时生效并记住，石墨推荐深色且允许随后覆盖', async () => {
    const ui = store();
    expect(COLOR_THEMES.map((item) => item.id)).toEqual([
      'celadon',
      'vermilion',
      'graphite',
      'cobalt',
      'lilac',
    ]);
    for (const item of COLOR_THEMES) {
      ui.setColorTheme(item.id);
      await nextTick();
      expect(document.documentElement.dataset.colorTheme).toBe(item.id);
      expect(ui.resolvedTheme).toBe(item.mode);
      expect(JSON.parse(saved!)).toMatchObject({ colorTheme: item.id, theme: item.mode });
    }
    ui.setColorTheme('graphite');
    ui.setTheme('light');
    await nextTick();
    expect(document.documentElement.dataset.theme).toBe('light');
    setActivePinia(createPinia());
    const restored = store();
    expect(restored.colorTheme).toBe('graphite');
    expect(restored.theme).toBe('light');
  });
});
