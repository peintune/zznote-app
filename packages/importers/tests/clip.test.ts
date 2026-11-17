/**
 * 网页剪藏（IMP-05）。
 *
 * 两个最常见的失败模式，各有一组测试：
 * 1. **正文提取挑错块** → 剪出来是导航栏或整页；
 * 2. **懒加载图片没处理** → 剪出来全是占位图（公众号的典型表现）。
 *
 * 用真实页面结构的 fixture 而不是随手编的 HTML：剪藏的难点全在「真实页面有多脏」。
 */

import { describe, expect, it } from 'vitest';

import {
  absoluteUrl,
  clipPage,
  collectImages,
  extFromUrl,
  extractArticle,
  isPlaceholder,
  pickImageUrl,
  rewriteImages,
} from '../src/index';

/** 一个典型博客页面：有导航、侧栏、正文、评论。 */
const BLOG_PAGE = `<!DOCTYPE html>
<html><head>
  <title>深入理解缓存策略 - 某技术博客</title>
  <meta charset="utf-8">
</head>
<body>
  <header class="site-header">
    <nav class="main-nav"><a href="/">首页</a><a href="/about">关于</a><a href="/tags">标签</a></nav>
  </header>
  <div class="container">
    <aside class="sidebar">
      <h3>热门文章</h3>
      <ul><li><a href="/p1">文章一</a></li><li><a href="/p2">文章二</a></li><li><a href="/p3">文章三</a></li></ul>
    </aside>
    <article class="post-content">
      <h1>深入理解缓存策略</h1>
      <p>缓存策略决定了系统的命中率。一个合理的策略需要在容量与新鲜度之间权衡，这是架构设计的核心问题之一。</p>
      <p>常见的策略有 LRU、LFU 与 FIFO。其中 LRU 最直观：淘汰最久未使用的项。但在扫描型负载下它表现很差。</p>
      <pre><code>cache.set(key, value, { ttl: 60 })</code></pre>
      <p>实践中往往需要组合策略，比如 LRU + TTL。这样既能控制内存，又能保证数据不会过时太久。</p>
    </article>
    <div class="comments">
      <h3>评论</h3>
      <p>写得很好，学到了很多东西，感谢分享这些经验。</p>
      <p>请问 LRU 在并发场景下需要加锁吗？还是说用无锁结构更好一些呢？</p>
    </div>
  </div>
  <footer class="site-footer"><p>版权所有</p></footer>
</body></html>`;

describe('正文提取', () => {
  it('挑出正文块而不是导航或侧栏', () => {
    const result = extractArticle(BLOG_PAGE);
    expect(result.html).toContain('缓存策略决定了系统的命中率');
    expect(result.html).toContain('LRU + TTL');
    // 导航、侧栏、评论都不该在正文里。
    expect(result.html).not.toContain('热门文章');
    expect(result.html).not.toContain('请问 LRU 在并发场景下');
  });

  it('提取标题（h1 优先于 title）', () => {
    const result = extractArticle(BLOG_PAGE);
    // `title` 带站点名后缀，`h1` 是干净的标题。
    expect(result.title).toBe('深入理解缓存策略');
  });

  it('没有 h1 时用 title 并去掉站点名', () => {
    const result = extractArticle(
      '<html><head><title>文章标题 - 站点名</title></head><body><p>正文内容足够长足够长足够长足够长足够长足够长足够长</p></body></html>',
    );
    expect(result.title).toBe('文章标题');
  });

  it('保留代码块', () => {
    const result = extractArticle(BLOG_PAGE);
    expect(result.html).toContain('cache.set');
  });

  it('置信度反映提取质量', () => {
    const good = extractArticle(BLOG_PAGE);
    expect(good.confidence).toBeGreaterThan(0.3);

    // 只有一小段文字：置信度低。
    const thin = extractArticle('<html><body><div>短</div></body></html>');
    expect(thin.confidence).toBeLessThan(0.5);
  });

  it('空页面返回空结果而不是抛错', () => {
    const result = extractArticle('');
    expect(result.html).toBe('');
    expect(result.confidence).toBe(0);
  });

  it('script/style 内容不进入正文', () => {
    const result = extractArticle(
      `<html><body><article><p>${'正文内容。'.repeat(30)}</p><script>alert('x')</script><style>.a{}</style></article></body></html>`,
    );
    expect(result.html).not.toContain('alert');
    expect(result.html).not.toContain('.a{}');
  });
});

describe('懒加载图片（公众号的典型结构）', () => {
  it('优先取 data-src（src 是占位图）', () => {
    const url = pickImageUrl({
      src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
      'data-src': 'https://mmbiz.qpic.cn/mmbiz_png/abc/640?wx_fmt=png',
    });
    expect(url).toBe('https://mmbiz.qpic.cn/mmbiz_png/abc/640?wx_fmt=png');
  });

  it('data-original 优先于 data-src（原图 > 缩略图）', () => {
    const url = pickImageUrl({
      src: 'placeholder.gif',
      'data-src': 'https://cdn/a-thumb.jpg',
      'data-original': 'https://cdn/a-full.jpg',
    });
    expect(url).toBe('https://cdn/a-full.jpg');
  });

  it('没有懒加载属性时用 src', () => {
    expect(pickImageUrl({ src: 'https://cdn/a.jpg' })).toBe('https://cdn/a.jpg');
  });

  it('全是占位图时返回 null', () => {
    expect(pickImageUrl({ src: 'data:image/gif;base64,R0lGODlhAQABAAAA' })).toBeNull();
    expect(pickImageUrl({ src: 'https://cdn/placeholder.png' })).toBeNull();
    expect(pickImageUrl({})).toBeNull();
  });

  it('识别占位图', () => {
    expect(isPlaceholder('')).toBe(true);
    expect(isPlaceholder('data:image/gif;base64,R0lGODlhAQABAAAA')).toBe(true);
    expect(isPlaceholder('https://x.com/blank.gif')).toBe(true);
    expect(isPlaceholder('https://cdn/a.jpg')).toBe(false);
  });

  it('从正文里收集图片并转绝对地址', () => {
    const html = `
      <p><img src="/images/a.png" alt="甲"></p>
      <p><img data-src="../b.jpg" src="placeholder.gif" alt="乙"></p>
      <p><img src="//cdn.example.com/c.webp"></p>`;
    const images = collectImages(html, 'https://example.com/posts/1');
    expect(images.map((image) => image.url)).toEqual([
      'https://example.com/images/a.png',
      'https://example.com/b.jpg',
      'https://cdn.example.com/c.webp',
    ]);
  });

  it('同一张图只收集一次', () => {
    const html = '<img src="https://cdn/a.jpg"><p>中间</p><img src="https://cdn/a.jpg">';
    expect(collectImages(html, 'https://x.com')).toHaveLength(1);
  });
});

describe('地址归一', () => {
  it('相对路径转绝对', () => {
    expect(absoluteUrl('/a.png', 'https://x.com/p/1')).toBe('https://x.com/a.png');
    expect(absoluteUrl('../a.png', 'https://x.com/p/1')).toBe('https://x.com/a.png');
    expect(absoluteUrl('//cdn/a.png', 'https://x.com')).toBe('https://cdn/a.png');
  });

  it('已是绝对地址或 data 时不变', () => {
    expect(absoluteUrl('https://a/b.png', 'https://x.com')).toBe('https://a/b.png');
    expect(absoluteUrl('data:image/png;base64,xx', 'https://x.com')).toBe(
      'data:image/png;base64,xx',
    );
  });

  it('公众号无扩展名的图片按 wx_fmt 推断', () => {
    expect(extFromUrl('https://mmbiz.qpic.cn/a/640?wx_fmt=png')).toBe('png');
    expect(extFromUrl('https://mmbiz.qpic.cn/a/640?wx_fmt=jpeg')).toBe('jpeg');
  });

  it('从路径取扩展名', () => {
    expect(extFromUrl('https://cdn/a.JPG')).toBe('jpg');
    expect(extFromUrl('https://cdn/a.webp?x=1')).toBe('webp');
  });

  it('未知扩展名回退 png', () => {
    expect(extFromUrl('https://cdn/a.php')).toBe('png');
    expect(extFromUrl('https://cdn/a')).toBe('png');
  });
});

describe('图片地址重写', () => {
  it('替换成附件名并清掉懒加载属性', () => {
    const html = '<img src="placeholder.gif" data-src="https://cdn/a.jpg">';
    const mapping = new Map([['https://cdn/a.jpg', 'clip-01-abc.jpg']]);
    const { html: out, failed } = rewriteImages(html, 'https://x.com', mapping);
    expect(out).toContain('src="clip-01-abc.jpg"');
    // 懒加载属性必须清掉：否则后续转换器可能又取到占位图。
    expect(out).not.toContain('data-src');
    expect(failed).toBe(0);
  });

  it('未下载的图标记 data-clip-failed 并保留原地址', () => {
    const html = '<img src="https://cdn/missing.jpg">';
    const { html: out, failed } = rewriteImages(html, 'https://x.com', new Map());
    expect(out).toContain('data-clip-failed="1"');
    // 保留原地址：用户还能手动补。
    expect(out).toContain('https://cdn/missing.jpg');
    expect(failed).toBe(1);
  });
});

describe('完整管线', () => {
  it('产出 Markdown + frontmatter', async () => {
    const result = await clipPage(BLOG_PAGE, {
      url: 'https://blog.example.com/posts/cache',
      now: new Date(2026, 10, 15),
    });

    expect(result.markdown).toContain('---');
    // URL 含冒号，YAML 里必须加引号（`source: https://...` 会被解析成嵌套）。
    expect(result.markdown).toContain('source: "https://blog.example.com/posts/cache"');
    expect(result.markdown).toContain('clipped: 2026-11-15');
    expect(result.markdown).toContain('缓存策略决定了系统的命中率');
    // 转成 Markdown 后不该残留 HTML 标签。
    expect(result.markdown).not.toContain('<p>');
    expect(result.title).toBe('深入理解缓存策略');
  });

  it('图片下载成功时替换成附件名并返回字节', async () => {
    const imageBytes = new Uint8Array([1, 2, 3]);
    // 把图片放进正文段落内部（真实页面的常见结构）。
    const withImage = BLOG_PAGE.replace(
      '<p>缓存策略决定',
      '<p><img data-src="https://cdn/a.png" src="placeholder.gif">缓存策略决定',
    );
    const result = await clipPage(withImage, {
      url: 'https://blog.example.com/posts/cache',
      fetchImage: async (url) =>
        url === 'https://cdn/a.png' ? { data: imageBytes, ext: 'png' } : null,
    });

    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0]!.data).toEqual(imageBytes);
    expect(result.markdown).toContain(result.attachments[0]!.name);
    expect(result.failedImages).toEqual([]);
  });

  it('单张图下载失败不影响整篇', async () => {
    const result = await clipPage(
      '<html><body><article><p>' +
        '这里是很长的正文内容。'.repeat(20) +
        '</p><img src="https://cdn/broken.png"></article></body></html>',
      {
        url: 'https://x.com/a',
        fetchImage: async () => null,
      },
    );
    // 正文照常产出，失败图片单独列出。
    expect(result.markdown).toContain('这里是很长的正文内容');
    expect(result.failedImages).toContain('https://cdn/broken.png');
    expect(result.attachments).toEqual([]);
  });

  it('提取失败且允许兜底时用整页', async () => {
    const thin = '<html><body><div>短</div></body></html>';
    const result = await clipPage(thin, { url: 'https://x.com', fallbackToFullPage: true });
    expect(result.markdown).toContain('短');
  });

  it('没有标题时从 URL 猜', async () => {
    const result = await clipPage(
      `<html><body><article><p>${'正文。'.repeat(100)}</p></article></body></html>`,
      { url: 'https://example.com/posts/my-great-article' },
    );
    expect(result.title).toBe('my-great-article');
  });

  it('frontmatter 里的标题含特殊字符时加引号', async () => {
    const result = await clipPage(
      `<html><head><title>标题: 带冒号</title></head><body><article><p>${'正文。'.repeat(100)}</p></article></body></html>`,
      { url: 'https://x.com' },
    );
    expect(result.markdown).toContain('title: "标题: 带冒号"');
  });
});
