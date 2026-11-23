/**
 * 把键盘事件转成 Electron 的加速键字符串（UI-11，快捷键录入）。
 *
 * 纯函数，不碰 DOM 与 Electron，便于在 Node 里单测。
 *
 * 规则：
 * - 只按修饰键（没有主键）时返回 `null`：这是「正在录入」，不是一个快捷键。
 * - 主键映射到 Electron 认识的名字（空格是 `Space`，字母是大写，方向键是 `Up` 等）。
 * - 修饰键统一写成 `CommandOrControl`（macOS 上是 Cmd，其它平台是 Ctrl），
 *   与默认值保持一致，换机器也不会错位。
 * - 结果必须通过共享的 `isValidAccelerator`，不合法返回 `null`。
 */

import { isValidAccelerator } from '@zznote/shared';

export interface KeyLike {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'OS']);

/** 把浏览器的 `code` 转成 Electron 的键名（优先看 code，避免输入法与键盘布局干扰）。 */
function mainKey(event: KeyLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const code = event.code;
  if (code === 'Space') return 'Space';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  const named: Record<string, string> = {
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Minus: '-',
    Equal: '=',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Backquote: '`',
  };
  return named[code] ?? null;
}

/**
 * 键盘事件 → 加速键。返回 `null` 表示这次按键还不能构成快捷键（只按了修饰键、
 * 或者主键不在支持的范围里、或者组合不合法）。
 */
export function acceleratorFromKeyboard(event: KeyLike): string | null {
  const key = mainKey(event);
  if (key === null) return null;
  const mods: string[] = [];
  if (event.metaKey || event.ctrlKey) mods.push('CommandOrControl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (mods.length === 0) return null;
  const accelerator = [...mods, key].join('+');
  return isValidAccelerator(accelerator) ? accelerator : null;
}

/** 给人看的写法：`CommandOrControl+Shift+Space` → `⌘⇧Space`（macOS）或 `Ctrl+Shift+Space`。 */
export function formatAccelerator(accelerator: string, mac: boolean): string {
  return accelerator
    .split('+')
    .map((part) => {
      if (part === 'CommandOrControl') return mac ? '⌘' : 'Ctrl';
      if (part === 'Alt') return mac ? '⌥' : 'Alt';
      if (part === 'Shift') return mac ? '⇧' : 'Shift';
      return part;
    })
    .join(mac ? '' : '+');
}
