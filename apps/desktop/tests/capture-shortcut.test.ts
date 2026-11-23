/**
 * 全局快捷键状态机与偏好（ED-08）。
 *
 * 重点是「被占用」与「开关」这两条：它们决定设置页能不能对用户说真话。
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readCapturePrefs, writeCapturePrefs } from '../src/main/capture-prefs';
import {
  CAPTURE_ACCELERATOR,
  createCaptureShortcut,
  type ShortcutApi,
} from '../src/main/capture-shortcut';
import { placeOnActiveDisplay } from '../src/main/capture-window';

/** 假的 globalShortcut：可以让 `register` 返回 false（被别的软件占了）。 */
function fakeApi(options: { taken?: boolean; throws?: boolean } = {}) {
  const registered = new Map<string, () => void>();
  const calls = { register: 0, unregister: 0 };
  const api: ShortcutApi = {
    register(accelerator, callback) {
      calls.register += 1;
      if (options.throws) throw new Error('invalid accelerator');
      if (options.taken) return false;
      registered.set(accelerator, callback);
      return true;
    },
    unregister(accelerator) {
      calls.unregister += 1;
      registered.delete(accelerator);
    },
    isRegistered: (accelerator) => registered.has(accelerator),
  };
  return { api, registered, calls };
}

describe('createCaptureShortcut', () => {
  it('注册成功后按下快捷键会触发回调', () => {
    const { api, registered } = fakeApi();
    let fired = 0;
    const shortcut = createCaptureShortcut(api, () => (fired += 1));
    expect(shortcut.enable()).toBe(true);
    expect(shortcut.registered()).toBe(true);
    registered.get(CAPTURE_ACCELERATOR)!();
    expect(fired).toBe(1);
  });

  it('被别的软件占用时 enable 返回 false，registered 也是 false（不对用户说「已启用」）', () => {
    const { api } = fakeApi({ taken: true });
    const shortcut = createCaptureShortcut(api, () => undefined);
    expect(shortcut.enable()).toBe(false);
    expect(shortcut.registered()).toBe(false);
  });

  it('register 抛异常也按「没注册上」处理，不向外抛', () => {
    const { api } = fakeApi({ throws: true });
    const shortcut = createCaptureShortcut(api, () => undefined);
    expect(() => shortcut.enable()).not.toThrow();
    expect(shortcut.registered()).toBe(false);
  });

  it('重复 enable 幂等：不重复注册（重复注册会让系统返回 false，被误判成被占用）', () => {
    const { api, calls } = fakeApi();
    const shortcut = createCaptureShortcut(api, () => undefined);
    shortcut.enable();
    expect(shortcut.enable()).toBe(true);
    expect(calls.register).toBe(1);
  });

  it('disable 真的注销，之后按快捷键不再触发', () => {
    const { api, registered } = fakeApi();
    const shortcut = createCaptureShortcut(api, () => undefined);
    shortcut.enable();
    shortcut.disable();
    expect(shortcut.registered()).toBe(false);
    expect(registered.has(CAPTURE_ACCELERATOR)).toBe(false);
  });

  it('没注册上就 disable：不去注销（那个快捷键可能属于别的软件）', () => {
    const { api, calls } = fakeApi({ taken: true });
    const shortcut = createCaptureShortcut(api, () => undefined);
    shortcut.enable();
    shortcut.disable();
    expect(calls.unregister).toBe(0);
  });

  it('先被占用、之后重新启用可以再试一次', () => {
    let taken = true;
    const registered = new Map<string, () => void>();
    const api: ShortcutApi = {
      register: (accelerator, callback) => {
        if (taken) return false;
        registered.set(accelerator, callback);
        return true;
      },
      unregister: (accelerator) => void registered.delete(accelerator),
      isRegistered: (accelerator) => registered.has(accelerator),
    };
    const shortcut = createCaptureShortcut(api, () => undefined);
    expect(shortcut.enable()).toBe(false);
    taken = false;
    expect(shortcut.enable()).toBe(true);
  });
});

describe('capture prefs', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const tmpFile = (): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-capture-prefs-'));
    dirs.push(dir);
    return path.join(dir, 'capture-prefs.json');
  };

  it('文件不存在时默认开启（手册 04 的默认）', () => {
    expect(readCapturePrefs(tmpFile())).toEqual({
      globalShortcut: true,
      accelerator: 'CommandOrControl+Shift+Space',
    });
  });

  it('关闭是用户的选择：写 false 落盘，重启后仍然关闭', () => {
    const file = tmpFile();
    expect(
      writeCapturePrefs(file, {
        globalShortcut: false,
        accelerator: 'CommandOrControl+Shift+Space',
      }),
    ).toBe(true);
    expect(readCapturePrefs(file)).toEqual({
      globalShortcut: false,
      accelerator: 'CommandOrControl+Shift+Space',
    });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      globalShortcut: false,
      accelerator: 'CommandOrControl+Shift+Space',
    });
  });

  it.each([
    ['坏 JSON', '{not json'],
    ['空文件', ''],
    ['字段类型不对', '{"globalShortcut":"no"}'],
    ['没有这个字段', '{}'],
  ])('%s → 回到默认值（开启），不抛', (_name, content) => {
    const file = tmpFile();
    writeFileSync(file, content);
    expect(readCapturePrefs(file)).toEqual({
      globalShortcut: true,
      accelerator: 'CommandOrControl+Shift+Space',
    });
  });

  it('写不进去（目录不存在）时返回 false 而不是抛', () => {
    expect(
      writeCapturePrefs('/nonexistent-dir-zz/capture-prefs.json', {
        globalShortcut: true,
        accelerator: 'CommandOrControl+Shift+Space',
      }),
    ).toBe(false);
  });
});

describe('placeOnActiveDisplay', () => {
  const size = { width: 560, height: 168 };

  it('在工作区水平居中、垂直放在上三分之一处', () => {
    expect(placeOnActiveDisplay({ x: 0, y: 0, width: 1440, height: 900 }, size)).toEqual({
      x: 440,
      y: 216,
    });
  });

  it('跟着显示器的原点走（副屏在左边时 x 为负）', () => {
    const pos = placeOnActiveDisplay({ x: -1920, y: 0, width: 1920, height: 1080 }, size);
    expect(pos.x).toBe(-1920 + (1920 - 560) / 2);
    expect(pos.x).toBeLessThan(0);
  });

  it('工作区有偏移（菜单栏）时 y 也要加上偏移', () => {
    const base = placeOnActiveDisplay({ x: 0, y: 0, width: 1440, height: 900 }, size);
    const shifted = placeOnActiveDisplay({ x: 0, y: 25, width: 1440, height: 875 }, size);
    expect(shifted.y).toBeGreaterThan(25);
    expect(shifted.y).not.toBe(base.y);
  });
});
