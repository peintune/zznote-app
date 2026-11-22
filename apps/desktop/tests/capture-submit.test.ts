/**
 * 快速记录小窗的键盘与提交规则（ED-08）。
 *
 * 最要紧的是输入法：中文用户在组词时按回车是确认候选词，这时保存会把半截拼音写进收集箱。
 */

import { describe, expect, it } from 'vitest';

import {
  canSubmitCapture,
  captureKeyAction,
  CAPTURE_MAX_CHARS,
  type KeyLike,
} from '../src/renderer/lib/capture-submit';

const key = (over: Partial<KeyLike>): KeyLike => ({
  key: 'Enter',
  shiftKey: false,
  isComposing: false,
  keyCode: 13,
  ...over,
});

describe('captureKeyAction', () => {
  it('Enter 保存、Shift+Enter 换行、Esc 放弃', () => {
    expect(captureKeyAction(key({}))).toBe('submit');
    expect(captureKeyAction(key({ shiftKey: true }))).toBe('newline');
    expect(captureKeyAction(key({ key: 'Escape', keyCode: 27 }))).toBe('cancel');
  });

  it('输入法组词中的 Enter 不保存（isComposing）', () => {
    expect(captureKeyAction(key({ isComposing: true }))).toBe('none');
  });

  it('macOS 上 compositionend 先于最后一次 keydown：isComposing 已是 false，要靠 keyCode 229', () => {
    expect(captureKeyAction(key({ isComposing: false, keyCode: 229 }))).toBe('none');
  });

  it('组词状态（compositionstart 记下的）也不保存', () => {
    expect(captureKeyAction(key({}), true)).toBe('none');
  });

  it('组词中的 Esc 也不放弃（Esc 是取消候选，不是关窗口）', () => {
    expect(captureKeyAction(key({ key: 'Escape', keyCode: 229, isComposing: true }))).toBe('none');
  });

  it('普通字符键什么都不做', () => {
    expect(captureKeyAction(key({ key: 'a', keyCode: 65 }))).toBe('none');
  });
});

describe('canSubmitCapture', () => {
  it.each([
    ['', false],
    ['   ', false],
    ['\n\t \n', false],
    ['一句话', true],
    ['  前后有空白  ', true],
  ])('%j → %s', (text, expected) => {
    expect(canSubmitCapture(text)).toBe(expected);
  });

  it('上限与契约一致', () => {
    expect(CAPTURE_MAX_CHARS).toBe(100_000);
  });
});
