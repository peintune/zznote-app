/**
 * 法务页面链接的核心测试（REL-03）。
 *
 * 重点：**未配置时不显示**（404 链接比不显示更糟）、只接受 https
 * （协议页被中间件替换等于法律文本被篡改）。
 */

import { describe, expect, it } from 'vitest';

import {
  EMPTY_LEGAL,
  LEGAL_TITLES,
  hasAnyLegalLink,
  isUsableLegalUrl,
  sanitizeLegalLinks,
} from '../src/index';

describe('法务链接校验', () => {
  it('只接受 https', () => {
    expect(isUsableLegalUrl('https://knownnote.com/privacy')).toBe(true);
    expect(isUsableLegalUrl('http://knownnote.com/privacy')).toBe(false);
    expect(isUsableLegalUrl('file:///etc/passwd')).toBe(false);
    expect(isUsableLegalUrl('javascript:alert(1)')).toBe(false);
    expect(isUsableLegalUrl('')).toBe(false);
    expect(isUsableLegalUrl('https://localhost')).toBe(false); // 没有点，不像域名
  });
});

describe('配置清洗', () => {
  it('把不合法的地址置空（界面只需判断非空）', () => {
    const links = sanitizeLegalLinks({
      home: 'https://knownnote.com',
      privacy: 'http://knownnote.com/privacy',
      terms: '',
      refund: 123,
    });
    expect(links.home).toBe('https://knownnote.com');
    expect(links.privacy).toBe('');
    expect(links.terms).toBe('');
    expect(links.refund).toBe('');
  });

  it('空配置时 hasAnyLegalLink 为 false（界面不显示链接区）', () => {
    expect(hasAnyLegalLink(EMPTY_LEGAL)).toBe(false);
    expect(hasAnyLegalLink({ ...EMPTY_LEGAL, home: 'https://a.com' })).toBe(false);
    expect(hasAnyLegalLink({ ...EMPTY_LEGAL, privacy: 'https://a.com/p' })).toBe(true);
  });

  it('三类页面都有标题（界面与日志共用，避免两处不一致）', () => {
    expect(LEGAL_TITLES.privacy).toBe('隐私政策');
    expect(LEGAL_TITLES.terms).toBe('用户协议');
    expect(LEGAL_TITLES.refund).toBe('退款说明');
  });
});
