/**
 * 快捷键录入：键盘事件 → 加速键（UI-11）。
 *
 * 最容易出错的是两类：只按修饰键时不能保存；转出来的字符串必须能被主进程的校验接受，
 * 否则界面能录、保存时才被拒，用户会以为坏了。
 */

import { describe, expect, it } from 'vitest';

import { isValidAccelerator } from '../../../packages/shared/src/accelerator';
import {
  acceleratorFromKeyboard,
  formatAccelerator,
  type KeyLike,
} from '../src/renderer/lib/accelerator-capture';

function press(key: string, code: string, mods: Partial<KeyLike> = {}): KeyLike {
  return {
    key,
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  };
}

describe('acceleratorFromKeyboard', () => {
  it('只按修饰键不是快捷键（还在录入中）', () => {
    expect(acceleratorFromKeyboard(press('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull();
    expect(acceleratorFromKeyboard(press('Meta', 'MetaLeft', { metaKey: true }))).toBeNull();
    expect(acceleratorFromKeyboard(press('Control', 'ControlLeft', { ctrlKey: true }))).toBeNull();
    expect(acceleratorFromKeyboard(press('Alt', 'AltLeft', { altKey: true }))).toBeNull();
  });

  it('无修饰键的单键不是快捷键（会和正常输入冲突）', () => {
    expect(acceleratorFromKeyboard(press(' ', 'Space'))).toBeNull();
    expect(acceleratorFromKeyboard(press('k', 'KeyK'))).toBeNull();
  });

  it('Cmd/Ctrl + Shift + Space 转成默认写法', () => {
    expect(acceleratorFromKeyboard(press(' ', 'Space', { metaKey: true, shiftKey: true }))).toBe(
      'CommandOrControl+Shift+Space',
    );
  });

  it('字母与数字用 code，不受输入法或布局影响', () => {
    expect(acceleratorFromKeyboard(press('n', 'KeyN', { metaKey: true, shiftKey: true }))).toBe(
      'CommandOrControl+Shift+N',
    );
    expect(acceleratorFromKeyboard(press('1', 'Digit1', { ctrlKey: true, altKey: true }))).toBe(
      'CommandOrControl+Alt+1',
    );
  });

  it('功能键与方向键有 Electron 的名字', () => {
    expect(acceleratorFromKeyboard(press('F5', 'F5', { metaKey: true }))).toBe(
      'CommandOrControl+F5',
    );
    expect(acceleratorFromKeyboard(press('ArrowUp', 'ArrowUp', { altKey: true }))).toBe('Alt+Up');
  });

  it('不认识的键返回 null，而不是拼出一个坏字符串', () => {
    expect(acceleratorFromKeyboard(press('Dead', 'IntlRo', { metaKey: true }))).toBeNull();
  });

  it('同时按 Cmd 和 Ctrl 只算一个修饰键（不产生重复）', () => {
    const out = acceleratorFromKeyboard(press('n', 'KeyN', { metaKey: true, ctrlKey: true }));
    expect(out).toBe('CommandOrControl+N');
  });

  it('转出来的每个结果都能通过主进程的同一份校验', () => {
    const samples: KeyLike[] = [
      press(' ', 'Space', { metaKey: true, shiftKey: true }),
      press('n', 'KeyN', { ctrlKey: true, altKey: true }),
      press('5', 'Digit5', { metaKey: true }),
      press('F12', 'F12', { altKey: true, shiftKey: true }),
    ];
    for (const sample of samples) {
      const out = acceleratorFromKeyboard(sample);
      expect(out).not.toBeNull();
      expect(isValidAccelerator(out!)).toBe(true);
    }
  });
});

describe('formatAccelerator', () => {
  it('macOS 上用符号，其它平台用文字', () => {
    expect(formatAccelerator('CommandOrControl+Shift+Space', true)).toBe('⌘⇧Space');
    expect(formatAccelerator('CommandOrControl+Shift+Space', false)).toBe('Ctrl+Shift+Space');
  });
});
