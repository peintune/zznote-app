import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ASSISTANT_ACCELERATOR } from '@zznote/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAssistantShortcut } from '../src/main/assistant-shortcut';
import type { ShortcutApi } from '../src/main/capture-shortcut';

const replacement = 'CommandOrControl+Alt+J';
let dir: string;
let keys: Map<string, () => void>;
const api: ShortcutApi = {
  isRegistered: (name) => keys.has(name),
  register(name, callback) {
    if (keys.has(name)) return false;
    keys.set(name, callback);
    return true;
  },
  unregister: (name) => void keys.delete(name),
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'zz-assistant-shortcut-'));
  keys = new Map();
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('AI 助手全局快捷键', () => {
  it('修改后换键，关闭时注销，重启保留配置', () => {
    const file = path.join(dir, 'prefs.json');
    const show = vi.fn();
    const shortcut = createAssistantShortcut(file, api, show, true);
    keys.get(ASSISTANT_ACCELERATOR)?.();
    expect(show).toHaveBeenCalledOnce();
    expect(shortcut.update({ accelerator: replacement }).registered).toBe(true);
    expect([...keys.keys()]).toEqual([replacement]);
    expect(shortcut.update({ globalShortcut: false }).registered).toBe(false);
    expect(keys.size).toBe(0);
    shortcut.stop();

    const restored = createAssistantShortcut(file, api, show, true);
    expect(restored.get()).toEqual({
      globalShortcut: false,
      accelerator: replacement,
      registered: false,
    });
    expect(restored.update({ globalShortcut: true }).registered).toBe(true);
    expect([...keys.keys()]).toEqual([replacement]);
  });

  it('新键被占用时保留当前快捷键，也能识别应用内的组合', () => {
    keys.set(replacement, () => undefined);
    const shortcut = createAssistantShortcut(path.join(dir, 'prefs.json'), api, vi.fn(), true);
    expect(() => shortcut.update({ accelerator: replacement })).toThrow(/无法注册/);
    expect(() => shortcut.update({ accelerator: 'CmdOrCtrl+J' })).toThrow(/应用内 AI 侧栏/);
    expect(shortcut.get()).toMatchObject({ accelerator: ASSISTANT_ACCELERATOR, registered: true });
  });

  it('写入失败时恢复上一个注册状态', () => {
    const file = path.join(dir, '不存在的目录', 'prefs.json');
    const shortcut = createAssistantShortcut(file, api, vi.fn(), true);
    expect(() => shortcut.update({ accelerator: replacement })).toThrow(/没有保存/);
    expect([...keys.keys()]).toEqual([ASSISTANT_ACCELERATOR]);
    expect(shortcut.get().accelerator).toBe(ASSISTANT_ACCELERATOR);
  });
});
