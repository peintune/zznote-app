/**
 * 修改快捷键（UI-11）：状态机的 change() 行为。
 *
 * 用户改快捷键时最容易出的问题是「改错或被占用，连原来的也丢了」。这里逐条钉住。
 */

import { describe, expect, it } from 'vitest';

import { createCaptureShortcut, type ShortcutApi } from '../src/main/capture-shortcut';

/** 假的 globalShortcut：`taken` 里的键注册会失败（被别的软件占用）。 */
function fakeApi(taken: string[] = []) {
  const registered = new Set<string>();
  const log: string[] = [];
  const api: ShortcutApi = {
    register(accelerator) {
      log.push(`register:${accelerator}`);
      if (taken.includes(accelerator)) return false;
      registered.add(accelerator);
      return true;
    },
    unregister(accelerator) {
      log.push(`unregister:${accelerator}`);
      registered.delete(accelerator);
    },
    isRegistered: (accelerator) => registered.has(accelerator),
  };
  return { api, registered, log };
}

describe('change：修改快捷键', () => {
  it('新键可用：旧键释放，新键生效，状态指向新键', () => {
    const { api, registered } = fakeApi();
    const shortcut = createCaptureShortcut(api, () => {}, 'Alt+N');
    shortcut.enable();
    expect(registered.has('Alt+N')).toBe(true);

    expect(shortcut.change('CommandOrControl+Shift+N')).toBe(true);
    expect(registered.has('Alt+N')).toBe(false);
    expect(registered.has('CommandOrControl+Shift+N')).toBe(true);
    expect(shortcut.accelerator()).toBe('CommandOrControl+Shift+N');
    expect(shortcut.registered()).toBe(true);
  });

  it('新键被占用：返回 false，旧键仍然持有（不能让用户连原来的也丢）', () => {
    const { api, registered } = fakeApi(['CommandOrControl+Shift+N']);
    const shortcut = createCaptureShortcut(api, () => {}, 'Alt+N');
    shortcut.enable();

    expect(shortcut.change('CommandOrControl+Shift+N')).toBe(false);
    expect(registered.has('Alt+N')).toBe(true);
    expect(shortcut.accelerator()).toBe('Alt+N');
    expect(shortcut.registered()).toBe(true);
  });

  it('新键被占用、且之前没启用：保持未启用，不凭空注册旧键', () => {
    const { api, registered } = fakeApi(['CommandOrControl+Shift+N']);
    const shortcut = createCaptureShortcut(api, () => {}, 'Alt+N');
    // 没有 enable()

    expect(shortcut.change('CommandOrControl+Shift+N')).toBe(false);
    expect(registered.has('Alt+N')).toBe(false);
    expect(shortcut.registered()).toBe(false);
  });

  it('改成同一个键：不做多余的注销再注册', () => {
    const { api, log } = fakeApi();
    const shortcut = createCaptureShortcut(api, () => {}, 'Alt+N');
    shortcut.enable();
    const before = log.length;
    expect(shortcut.change('Alt+N')).toBe(true);
    expect(log.length).toBe(before);
  });

  it('改键后关闭：注销的是新键，不是旧键', () => {
    const { api, registered } = fakeApi();
    const shortcut = createCaptureShortcut(api, () => {}, 'Alt+N');
    shortcut.enable();
    shortcut.change('CommandOrControl+Shift+N');
    shortcut.disable();
    expect(registered.size).toBe(0);
    expect(shortcut.registered()).toBe(false);
  });

  it('改键后再启用：用的是新键', () => {
    const { api, registered } = fakeApi();
    const shortcut = createCaptureShortcut(api, () => {}, 'Alt+N');
    shortcut.change('CommandOrControl+Shift+N');
    expect(shortcut.enable()).toBe(true);
    expect([...registered]).toEqual(['CommandOrControl+Shift+N']);
  });
});
