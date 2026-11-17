/**
 * 错误码 → 用户文案（UI-07）。
 *
 * 这一层的意义：`errors.ts` 的注释要求「界面按 code 显示中文提示，message
 * 只用于日志」，但之前没实现，用户看到的是 `file changed on disk`。
 *
 * 测试重点不是「每个码都翻对」，而是守住两条策略：
 * 1. 已知码必须翻成中文；
 * 2. **未知码必须原样露出**——隐藏一个未知故障比显示技术消息更糟。
 */

import { describe, expect, it } from 'vitest';

import { friendlyError } from '../src/renderer/lib/error-messages';

describe('已知错误码', () => {
  it('冲突提示是可读中文', () => {
    const text = friendlyError('ZZ_EXTERNAL_CONFLICT', 'file changed on disk');
    expect(text).toBe('文件已被其它程序修改，请重新打开确认');
    // 不能残留原始英文
    expect(text).not.toContain('disk');
  });

  it('文件不存在', () => {
    expect(friendlyError('ZZ_FILE_NOT_FOUND', 'ENOENT')).toContain('不存在');
  });

  it('路径越界', () => {
    expect(friendlyError('ZZ_PATH_OUTSIDE_VAULT', 'path rejected: parent segment')).toContain(
      '超出笔记库',
    );
  });

  it('共性：文案短（状态栏只有一行）', () => {
    const codes = [
      'ZZ_EXTERNAL_CONFLICT',
      'ZZ_FILE_NOT_FOUND',
      'ZZ_ALREADY_EXISTS',
      'ZZ_PATH_OUTSIDE_VAULT',
      'ZZ_TRASH_UNAVAILABLE',
      'ZZ_VAULT_NOT_FOUND',
      'ZZ_INDEX_UNAVAILABLE',
      'ZZ_INDEX_FAILED',
      'ZZ_INVALID_INPUT',
      'ZZ_CHANNEL_NOT_FOUND',
      'ZZ_FORBIDDEN_URL',
      'ZZ_INTERNAL_ERROR',
    ];
    for (const code of codes) {
      const text = friendlyError(code, 'raw');
      expect(text.length, `${code} 文案过长: ${text}`).toBeLessThanOrEqual(24);
    }
  });
});

describe('未知错误码', () => {
  it('原样露出原始消息，不吞掉', () => {
    // 这条很重要：以后新增错误码但忘了配文案时，用户至少能看到线索，
    // 而不是一个「出错了」的空壳。
    expect(friendlyError('ZZ_SOMETHING_NEW', 'internal detail here')).toBe('internal detail here');
  });

  it('code 为空/未定义时用原始消息', () => {
    expect(friendlyError(null, 'raw msg')).toBe('raw msg');
    expect(friendlyError(undefined, 'raw msg')).toBe('raw msg');
    expect(friendlyError('', 'raw msg')).toBe('raw msg');
  });
});
