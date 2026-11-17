/**
 * 更新检查的核心测试（REL-02）。
 *
 * 重点是**版本比较**（字符串比较会让 1.10.0 < 1.9.0）与**地址安全**
 * （http 的安装包链接等于给中间人一个替换机会）。
 */

import { describe, expect, it } from 'vitest';

import {
  compareVersions,
  currentPlatform,
  evaluateUpdate,
  isSafeDownloadUrl,
  parseVersion,
  type UpdateInfo,
} from '../src/index';

const mkInfo = (overrides: Partial<UpdateInfo> = {}): UpdateInfo => ({
  version: '1.2.0',
  pubDate: '2026-01-01T00:00:00Z',
  notes: '修了几个问题',
  platforms: {
    'darwin-aarch64': { url: 'https://example.com/zznote-1.2.0-arm64.dmg' },
  },
  ...overrides,
});

describe('版本解析与比较', () => {
  it('解析三段版本', () => {
    expect(parseVersion('1.2.3')).toEqual({ nums: [1, 2, 3], pre: '' });
    expect(parseVersion('v1.2.3')).toEqual({ nums: [1, 2, 3], pre: '' });
    expect(parseVersion('1.2.3-beta.1')).toEqual({ nums: [1, 2, 3], pre: 'beta.1' });
    expect(parseVersion('1.2')).toBeNull();
    expect(parseVersion('abc')).toBeNull();
  });

  it('按数字比较而不是字符串', () => {
    // 字符串比较会得出 '1.10.0' < '1.9.0'（'1'<'9'），这是必须避免的经典坑。
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.9.0', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });

  it('预发布版小于同版本正式版', () => {
    expect(compareVersions('1.2.3', '1.2.3-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3-beta.1', '1.2.3')).toBeLessThan(0);
    expect(compareVersions('1.2.3-beta.2', '1.2.3-beta.1')).toBeGreaterThan(0);
  });

  it('畸形版本视为最旧（不会因服务端出错而永不更新）', () => {
    expect(compareVersions('bad', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', 'bad')).toBeGreaterThan(0);
  });
});

describe('平台识别', () => {
  it('mac 按架构区分 arm64/x64', () => {
    expect(currentPlatform('darwin', 'arm64')).toBe('darwin-aarch64');
    expect(currentPlatform('darwin', 'x64')).toBe('darwin-x86_64');
  });

  it('win/linux 只有一个架构标识', () => {
    expect(currentPlatform('win32', 'x64')).toBe('windows-x86_64');
    expect(currentPlatform('linux', 'x64')).toBe('linux-x86_64');
  });

  it('未知平台返回 null', () => {
    expect(currentPlatform('freebsd', 'x64')).toBeNull();
  });
});

describe('下载地址安全', () => {
  it('只接受 https', () => {
    expect(isSafeDownloadUrl('https://example.com/a.dmg')).toBe(true);
    expect(isSafeDownloadUrl('http://example.com/a.dmg')).toBe(false);
    expect(isSafeDownloadUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeDownloadUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeDownloadUrl('')).toBe(false);
  });
});

describe('更新判定', () => {
  it('服务端没发布过版本时返回 none', () => {
    expect(evaluateUpdate(mkInfo({ version: '' }), '1.0.0', 'darwin-aarch64')).toEqual({
      kind: 'none',
    });
  });

  it('版本相同或更旧时返回 none', () => {
    expect(evaluateUpdate(mkInfo({ version: '1.2.0' }), '1.2.0', 'darwin-aarch64').kind).toBe(
      'none',
    );
    expect(evaluateUpdate(mkInfo({ version: '1.1.0' }), '1.2.0', 'darwin-aarch64').kind).toBe(
      'none',
    );
  });

  it('有新版本时返回版本、更新说明与下载地址', () => {
    const result = evaluateUpdate(mkInfo(), '1.1.0', 'darwin-aarch64');
    expect(result.kind).toBe('available');
    if (result.kind !== 'available') return;
    expect(result.version).toBe('1.2.0');
    expect(result.notes).toContain('问题');
    expect(result.target?.url).toContain('.dmg');
  });

  it('当前平台没有下载地址时仍报告有新版本，但 target 为 null', () => {
    // 界面应显示「有新版本，请到官网下载」而不是「无更新」。
    const result = evaluateUpdate(mkInfo(), '1.1.0', 'windows-x86_64');
    expect(result.kind).toBe('available');
    if (result.kind !== 'available') return;
    expect(result.target).toBeNull();
  });

  it('http 下载地址被丢弃（不给可被替换的安装包）', () => {
    const info = mkInfo({
      platforms: { 'darwin-aarch64': { url: 'http://example.com/a.dmg' } },
    });
    const result = evaluateUpdate(info, '1.1.0', 'darwin-aarch64');
    expect(result.kind).toBe('available');
    if (result.kind !== 'available') return;
    expect(result.target).toBeNull();
  });

  it('服务端版本号畸形时返回 error 而不是假装有更新', () => {
    const result = evaluateUpdate(mkInfo({ version: 'abc' }), '1.0.0', 'darwin-aarch64');
    expect(result.kind).toBe('error');
  });
});
