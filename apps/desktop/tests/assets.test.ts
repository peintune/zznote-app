/**
 * 图片路径映射（UI-04）。
 *
 * 这个函数修的是「笔记里粘贴的图片显示不出来」：相对路径被浏览器解析成
 * `zznote-file://app/...`（应用静态资源域）而不是 `//vault/...`（笔记库域）。
 *
 * 两个方向都要测：`assetUrl` 负责显示，`assetSrc` 负责存回去。
 * **后者出错更危险**——会把 `zznote-file://` 写进 Markdown，用户用 Obsidian
 * 打开就全是断图。
 */

import { describe, expect, it } from 'vitest';

import { assetSrc, assetUrl } from '../src/renderer/lib/assets';

describe('assetUrl：相对路径 → 可渲染 URL', () => {
  it('笔记库内相对路径走 vault 域', () => {
    expect(assetUrl('附件/a.png')).toBe('zznote-file://vault/%E9%99%84%E4%BB%B6/a.png');
  });

  it('去掉 ./ 与前导 /', () => {
    expect(assetUrl('./附件/a.png')).toBe(assetUrl('附件/a.png'));
    expect(assetUrl('/附件/a.png')).toBe(assetUrl('附件/a.png'));
  });

  it('文件名里的 # 与 ? 被编码，不会当成 fragment/query', () => {
    const url = assetUrl('附件/a#1?.png');
    expect(url).not.toContain('#');
    expect(url).not.toContain('?');
    expect(assetSrc(url)).toBe('附件/a#1?.png');
  });

  it('外链与 data URL 原样返回', () => {
    expect(assetUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(assetUrl('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
    expect(assetUrl('blob:zznote-file://abc')).toBe('blob:zznote-file://abc');
  });

  it('已是协议 URL 时幂等，不二次编码', () => {
    const once = assetUrl('附件/a.png');
    expect(assetUrl(once)).toBe(once);
  });

  it('空串返回空串', () => {
    expect(assetUrl('')).toBe('');
    expect(assetUrl('   ')).toBe('');
  });
});

describe('assetSrc：可渲染 URL → Markdown 相对路径', () => {
  it('还原成相对路径（保存时用）', () => {
    expect(assetSrc('zznote-file://vault/%E9%99%84%E4%BB%B6/a.png')).toBe('附件/a.png');
  });

  it('非 vault 域原样返回', () => {
    expect(assetSrc('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(assetSrc('附件/a.png')).toBe('附件/a.png');
  });

  it('往返一致', () => {
    for (const original of ['附件/a.png', '附件/2026-11/粘贴-1.png', 'a b/c.png']) {
      expect(assetSrc(assetUrl(original))).toBe(original);
    }
  });

  it('编码损坏时不抛异常（不因为一张图让整篇保存失败）', () => {
    expect(() => assetSrc('zznote-file://vault/%E0%A4%A')).not.toThrow();
  });
});
