/**
 * 加速键格式校验（UI-11，共享包）。
 *
 * 这是契约（zod）与主进程共用的那一份规则。转换器前面有自己的检查，所以直接在这里
 * 逐类钉死拒绝的情况，否则转换器的防护一旦失效，没有任何测试会发现。
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_ACCELERATOR, isValidAccelerator } from '../../../packages/shared/src/accelerator';

describe('isValidAccelerator', () => {
  it('接受默认值与常见写法', () => {
    expect(isValidAccelerator(DEFAULT_ACCELERATOR)).toBe(true);
    expect(isValidAccelerator('Alt+Space')).toBe(true);
    expect(isValidAccelerator('CommandOrControl+Alt+N')).toBe(true);
    expect(isValidAccelerator('Control+Option+Space')).toBe(true);
  });

  it('拒绝没有修饰键的单键（会和正常输入冲突）', () => {
    expect(isValidAccelerator('Space')).toBe(false);
    expect(isValidAccelerator('N')).toBe(false);
  });

  it('拒绝只有修饰键、没有主键', () => {
    expect(isValidAccelerator('Shift+Control')).toBe(false);
    expect(isValidAccelerator('CommandOrControl+Shift+Shift')).toBe(false);
  });

  it('拒绝重复的修饰键', () => {
    expect(isValidAccelerator('Shift+Shift+N')).toBe(false);
    expect(isValidAccelerator('CommandOrControl+Control+N')).toBe(true); // 两个不同的名字，各表示一个修饰键
  });

  it('拒绝不认识的修饰键（写错的名字 Electron 也不认）', () => {
    expect(isValidAccelerator('Hyper+N')).toBe(false);
    expect(isValidAccelerator('Win+N')).toBe(false);
  });

  it('拒绝空段（多余的加号或空格）', () => {
    expect(isValidAccelerator('CommandOrControl++N')).toBe(false);
    expect(isValidAccelerator('+N')).toBe(false);
    expect(isValidAccelerator('')).toBe(false);
  });
});
