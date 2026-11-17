/**
 * HTML 安全预览的逻辑层（PV-02）。
 *
 * 重点覆盖手册 05 的「必须的测试」里能纯逻辑验证的部分：
 * 脚本/事件属性由 DOMPurify 负责（E2E 验），**路径穿越、远程拦截、CSP 注入**在这里验。
 */

import { describe, expect, it } from 'vitest';

import {
  buildSafeDocument,
  injectCsp,
  isRelativeUrl,
  isRemoteUrl,
  resolveWithinBase,
  rewriteResources,
} from '../src/html';

const POLICY = { baseDir: 'notes', allowRemote: false };

describe('isRemoteUrl', () => {
  it('识别 http / https', () => {
    expect(isRemoteUrl('http://a.com/x.png')).toBe(true);
    expect(isRemoteUrl('HTTPS://a.com/x.png')).toBe(true);
  });

  it('协议相对地址也算远程', () => {
    expect(isRemoteUrl('//cdn.a.com/x.js')).toBe(true);
  });

  it('本地与内联不算', () => {
    expect(isRemoteUrl('img/a.png')).toBe(false);
    expect(isRemoteUrl('data:image/png;base64,xx')).toBe(false);
    expect(isRemoteUrl('zznote-file://vault/a.png')).toBe(false);
  });
});

describe('isRelativeUrl', () => {
  it('相对路径要改写', () => {
    expect(isRelativeUrl('a.png')).toBe(true);
    expect(isRelativeUrl('./a.png')).toBe(true);
    expect(isRelativeUrl('../a.png')).toBe(true);
    expect(isRelativeUrl('/root-relative.png')).toBe(true);
  });

  it('锚点、空值、绝对地址不改写', () => {
    expect(isRelativeUrl('#top')).toBe(false);
    expect(isRelativeUrl('')).toBe(false);
    expect(isRelativeUrl('mailto:a@b.com')).toBe(false);
    expect(isRelativeUrl('data:text/plain,x')).toBe(false);
    expect(isRelativeUrl('zznote-file://vault/a.png')).toBe(false);
  });
});

describe('resolveWithinBase', () => {
  it('拼到 baseDir 下面', () => {
    expect(resolveWithinBase('notes', 'a.png')).toBe('notes/a.png');
    expect(resolveWithinBase('', 'a.png')).toBe('a.png');
    expect(resolveWithinBase('a/b', 'c/d.png')).toBe('a/b/c/d.png');
  });

  it('`.` 与 `..` 会规范化', () => {
    expect(resolveWithinBase('notes/sub', '../a.png')).toBe('notes/a.png');
    expect(resolveWithinBase('notes', './a/./b.png')).toBe('notes/a/b.png');
  });

  it('越界返回 null', () => {
    expect(resolveWithinBase('notes', '../../etc/passwd')).toBeNull();
    expect(resolveWithinBase('', '../a.png')).toBeNull();
  });

  it('编码后的穿越也要挡住', () => {
    expect(resolveWithinBase('notes', '%2e%2e/%2e%2e/etc/passwd')).toBeNull();
  });
});

describe('rewriteResources', () => {
  it('相对图片改写为 zznote-file://', () => {
    const { html, rewritten } = rewriteResources('<img src="img/a.png">', POLICY);
    expect(html).toContain('src="zznote-file://vault/notes/img/a.png"');
    expect(rewritten).toBe(1);
  });

  it('远程资源默认被移除属性并计数', () => {
    const { html, blockedRemote } = rewriteResources(
      '<img src="https://a.com/x.png"><link rel="stylesheet" href="https://a.com/x.css">',
      POLICY,
    );
    expect(html).not.toContain('https://a.com');
    expect(blockedRemote).toBe(2);
  });

  it('放行远程后保持原样', () => {
    const { html, blockedRemote } = rewriteResources('<img src="https://a.com/x.png">', {
      baseDir: '',
      allowRemote: true,
    });
    expect(html).toContain('https://a.com/x.png');
    expect(blockedRemote).toBe(0);
  });

  it('越界的相对路径被清空', () => {
    const { html } = rewriteResources('<img src="../../etc/passwd">', POLICY);
    expect(html).toContain('src=""');
    expect(html).not.toContain('etc/passwd');
  });

  it('`<base>` 被整体移除（防止重定向相对路径）', () => {
    const { html } = rewriteResources('<head><base href="https://evil.com/"></head>', POLICY);
    expect(html).not.toContain('<base');
    expect(html).not.toContain('evil.com');
  });

  it('锚点链接保持原样（不改成协议地址）', () => {
    const { html } = rewriteResources('<a href="other.html">x</a>', POLICY);
    expect(html).toContain('href="other.html"');
  });

  it('单个与多个属性的写法都能处理', () => {
    const { html } = rewriteResources(
      `<img src='a.png'><video poster=b.jpg src="v.mp4"></video>`,
      POLICY,
    );
    // 改写后统一用双引号（实现上简单且合法），三种原始写法都能识别。
    expect(html).toContain('src="zznote-file://vault/notes/a.png"');
    expect(html).toContain('src="zznote-file://vault/notes/v.mp4"');
    expect(html).toContain('poster="zznote-file://vault/notes/b.jpg"');
  });

  it('srcset 逐个 URL 改写，远程项被剔除', () => {
    const { html } = rewriteResources(
      '<img srcset="a.png 1x, https://b.com/x.png 2x, c.png 3x">',
      POLICY,
    );
    expect(html).toContain('zznote-file://vault/notes/a.png 1x');
    expect(html).toContain('zznote-file://vault/notes/c.png 3x');
    expect(html).not.toContain('b.com');
  });

  it('已经是协议的地址不重复改写', () => {
    const { html, rewritten } = rewriteResources(
      '<img src="zznote-file://vault/notes/a.png">',
      POLICY,
    );
    expect(html).toBe('<img src="zznote-file://vault/notes/a.png">');
    expect(rewritten).toBe(0);
  });

  it('没有资源的裸标签不受影响', () => {
    const { html } = rewriteResources('<p class="x">文字</p>', POLICY);
    expect(html).toBe('<p class="x">文字</p>');
  });
});

describe('injectCsp', () => {
  it('插到已有 <head> 开头', () => {
    const out = injectCsp('<html><head><title>t</title></head></html>', false);
    expect(out).toMatch(/<head><meta http-equiv="Content-Security-Policy"/);
    expect(out).toContain("script-src 'none'");
  });

  it('没有 <head> 时补一个', () => {
    const out = injectCsp('<html><body>x</body></html>', false);
    expect(out).toContain('<head><meta http-equiv="Content-Security-Policy"');
  });

  it('完全没有 html 结构时也能注入', () => {
    expect(injectCsp('<p>x</p>', false)).toMatch(/^<head><meta/);
  });

  it('放行远程时 img-src 带 https', () => {
    expect(injectCsp('<html><head></head></html>', true)).toContain(
      'img-src zznote-file: data: blob: https:',
    );
  });

  it('不放行远程时不含 https', () => {
    const out = injectCsp('<html><head></head></html>', false);
    expect(out).not.toContain('https:');
    expect(out).toContain("connect-src 'none'");
  });
});

describe('buildSafeDocument', () => {
  it('改写 + 注入一次完成', () => {
    const { html, blockedRemote, rewritten } = buildSafeDocument(
      '<html><head></head><body><img src="a.png"><img src="https://b.com/x.png"></body></html>',
      POLICY,
    );
    expect(html).toContain('zznote-file://vault/notes/a.png');
    expect(html).toContain("script-src 'none'");
    expect(rewritten).toBe(1);
    expect(blockedRemote).toBe(1);
  });

  it('脚本标签原样保留（交给 DOMPurify 与 CSP 双重拦截）', () => {
    // 本函数不做清洗，也不该假装做了——所以断言的是「CSP 一定在」。
    const { html } = buildSafeDocument('<script>alert(1)</script>', POLICY);
    expect(html).toContain("script-src 'none'");
  });
});
