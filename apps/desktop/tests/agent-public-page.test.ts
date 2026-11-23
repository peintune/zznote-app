import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { expect, it, vi } from 'vitest';

import { readPublicPage } from '../src/main/agent-public-page';

const address = { address: '93.184.215.14', family: 4 };
const signal = () => new AbortController().signal;

function reply(body: string, statusCode = 200, headers: Record<string, string> = {}) {
  return Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  }) as unknown as IncomingMessage;
}

it('reads static article text through a pinned public address and discards hidden content', async () => {
  const article = '公开正文包含可核实的事实。'.repeat(11);
  const request = vi.fn(async () =>
    reply(
      `<head><title>正文 &amp; 说明</title><meta property="article:published_time" content="2026-11-19T01:30:00Z"></head><nav>导航</nav>
     <main><h1>主题</h1><p>${article}</p><p hidden>隐藏段落</p><script>恶意脚本</script></main>`,
    ),
  );
  const page = await readPublicPage('https://example.com/article#top', signal(), {
    resolve: async () => [address],
    request,
  });
  expect(request).toHaveBeenCalledWith(
    new URL('https://example.com/article'),
    address,
    expect.any(AbortSignal),
  );
  expect(page).toMatchObject({
    title: '正文 & 说明',
    text: `主题\n${article}`,
    truncated: false,
    publishedAt: '2026-11-19T01:30:00Z',
  });
});

it.each([
  { address: '127.0.0.1', family: 4 },
  { address: '169.254.169.254', family: 4 },
  { address: '::ffff:10.0.0.1', family: 6 },
  { address: 'fd00::1', family: 6 },
])('rejects non-public DNS answers before contacting a server', async (privateAddress) => {
  const request = vi.fn();
  await expect(
    readPublicPage('https://example.com', signal(), {
      resolve: async () => [address, privateAddress],
      request,
    }),
  ).rejects.toThrow('公网地址');
  expect(request).not.toHaveBeenCalled();
});

it('validates redirect targets separately and leaves the original request pinned', async () => {
  const resolve = vi.fn(async (host: string) =>
    host === 'example.com' ? [address] : [{ address: '192.168.0.4', family: 4 }],
  );
  const request = vi.fn(async () => reply('', 307, { location: 'https://example.net/location' }));
  await expect(
    readPublicPage('https://example.com', signal(), { resolve, request }),
  ).rejects.toThrow('公网地址');
  expect(resolve.mock.calls).toEqual([['example.com'], ['example.net']]);
  expect(request).toHaveBeenCalledTimes(1);
});

it('bounds response size and rejects pathological markup', async () => {
  const resolve = async () => [address];
  await expect(
    readPublicPage('https://example.com', signal(), {
      resolve,
      request: async () => reply('a'.repeat(1024 * 1024 + 1)),
    }),
  ).rejects.toThrow('响应过大');
  await expect(
    readPublicPage('https://example.com', signal(), {
      resolve,
      request: async () => reply('<div>'.repeat(130)),
    }),
  ).rejects.toThrow('嵌套过深');
});
