/**
 * 全局快捷键（加速键）的格式规则（UI-11）。
 *
 * 放在 shared：契约（zod）和主进程用同一份规则，不会出现「界面允许、主进程拒绝」或反过来。
 *
 * 这里只判断**格式**：必须有一个主键、修饰键只能是 Electron 认识的那些、不能重复。
 * 能不能真的注册，要交给 `globalShortcut.register` 判定（可能被别的软件占用）。
 */

const MODIFIERS = new Set([
  'Command',
  'Cmd',
  'Control',
  'Ctrl',
  'CommandOrControl',
  'CmdOrCtrl',
  'Alt',
  'Option',
  'AltGr',
  'Shift',
  'Super',
  'Meta',
]);

/** 默认快捷键。macOS 上是 Cmd+Shift+Space；Windows/Linux 上是 Ctrl+Shift+Space。 */
export const DEFAULT_ACCELERATOR = 'CommandOrControl+Shift+Space';

export function isValidAccelerator(accelerator: string): boolean {
  const parts = accelerator.split('+').map((part) => part.trim());
  if (parts.some((part) => part === '')) return false;
  const key = parts[parts.length - 1]!;
  const mods = parts.slice(0, -1);
  if (MODIFIERS.has(key)) return false;
  if (mods.length === 0) return false;
  if (!mods.every((mod) => MODIFIERS.has(mod))) return false;
  return new Set(mods).size === mods.length;
}
