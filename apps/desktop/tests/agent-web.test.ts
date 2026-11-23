import { describe, expect, it, vi } from 'vitest';

import { searchPublicWeb } from '../src/main/agent-web';

describe('Agent web search', () => {
  const signal = new AbortController().signal;

  it('uses a fixed host and returns only bounded public web sources', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        web: {
          results: [
            {
              title: '<b>上海天气</b>',
              url: 'https://example.com/weather',
              description: '当地时间 9:00 更新',
            },
            { title: 'Unsafe link', url: 'file:///notes.md', description: '' },
            {
              title: 'Embedded credentials',
              url: 'https://user:password@example.com/',
              description: '',
            },
          ],
        },
      }),
    );
    expect(await searchPublicWeb('上海天气', signal, 'test-key', fetcher)).toEqual([
      { title: '上海天气', url: 'https://example.com/weather', excerpt: '当地时间 9:00 更新' },
    ]);
    const [input, options] = fetcher.mock.calls[0] ?? [];
    expect(input).toBeInstanceOf(URL);
    expect(String(input)).toBe(
      'https://api.search.brave.com/res/v1/web/search?q=%E4%B8%8A%E6%B5%B7%E5%A4%A9%E6%B0%94&count=5&text_decorations=false',
    );
    expect(options?.redirect).toBe('error');
  });

  it('reports unconfigured and upstream failures without exposing the key or response body', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('private details', { status: 401 }));
    await expect(searchPublicWeb('上海天气', signal, '', fetcher)).rejects.toThrow('尚未配置');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(searchPublicWeb('上海天气', signal, 'test-key', fetcher)).rejects.toThrow(
      '暂时不可用',
    );
  });
});
