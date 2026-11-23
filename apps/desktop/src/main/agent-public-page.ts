import { lookup } from 'node:dns/promises';
import { request as requestHttp, type IncomingMessage } from 'node:http';
import { request as requestHttps } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { publicPageText } from '@zznote/importers';

const MAX_BODY = 1024 * 1024;
const MAX_TEXT = 9000;
const blocked = new BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(prefix, bits, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [prefix, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blocked.addSubnet(prefix, bits, 'ipv6');
}

function publicAddress(address: string, family: number): boolean {
  if (family !== isIP(address)) return false;
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

function validateUrl(url: URL): void {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    isIP(host.replace(/^\[|\]$/g, '')) ||
    /(?:^|\.)(localhost|local|internal|invalid|test|home\.arpa)$/.test(host)
  ) {
    throw new Error('只支持公开网站的标准 HTTP 或 HTTPS 地址。');
  }
}

type ResolvedHost = { address: string; family: number };
type PageRequest = (url: URL, host: ResolvedHost, signal: AbortSignal) => Promise<IncomingMessage>;

const requestPublicPage: PageRequest = (url, host, signal) =>
  new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const request = (secure ? requestHttps : requestHttp)(
      {
        protocol: url.protocol,
        hostname: host.address,
        family: host.family,
        servername: url.hostname,
        port: secure ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        agent: false,
        signal,
        headers: {
          Host: url.host,
          Accept: 'text/html,text/plain',
          'Accept-Encoding': 'identity',
          'User-Agent': 'ZzNote-Agent/1.0',
        },
      },
      resolve,
    );
    request.once('error', reject);
    request.end();
  });

function resolveHost(
  host: string,
  signal: AbortSignal,
  resolve: (host: string) => Promise<ResolvedHost[]>,
): Promise<ResolvedHost[]> {
  return new Promise((done, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void resolve(host)
      .then(done, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

export async function readPublicPage(
  raw: string,
  signal: AbortSignal,
  deps: {
    resolve?: (host: string) => Promise<ResolvedHost[]>;
    request?: PageRequest;
  } = {},
) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    url.hash = '';
    validateUrl(url);
    const records = await resolveHost(
      url.hostname,
      bounded,
      deps.resolve ?? ((host) => lookup(host, { all: true, order: 'ipv4first' })),
    );
    if (!records.length || records.some(({ address, family }) => !publicAddress(address, family)))
      throw new Error('网页地址无法验证为公网地址。');
    bounded.throwIfAborted();
    const reply = await (deps.request ?? requestPublicPage)(url, records[0]!, bounded);
    try {
      const status = reply.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && reply.headers.location) {
        url = new URL(reply.headers.location, url);
        continue;
      }
      const mime = reply.headers['content-type'] ?? '';
      if (
        status !== 200 ||
        !/^text\/(html|plain)(?:;|$)/i.test(mime) ||
        (reply.headers['content-encoding'] && reply.headers['content-encoding'] !== 'identity')
      )
        throw new Error('该网页未返回可读取的公开正文。');
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of reply as AsyncIterable<Buffer>) {
        bounded.throwIfAborted();
        bytes += chunk.byteLength;
        if (bytes > MAX_BODY) throw new Error('网页响应过大，无法读取正文。');
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      const charset =
        /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(mime)?.[1] ??
        /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(buffer.subarray(0, 2048).toString('ascii'))?.[1];
      let text: string;
      try {
        text = new TextDecoder(charset ?? 'utf-8').decode(buffer);
      } catch {
        text = new TextDecoder().decode(buffer);
      }
      const result = /^text\/html/i.test(mime)
        ? publicPageText(text, MAX_TEXT)
        : {
            title: '',
            publishedAt: undefined,
            text: text.trim().slice(0, MAX_TEXT),
            truncated: text.trim().length > MAX_TEXT,
          };
      if (!result.text) throw new Error('网页没有可用的静态正文。');
      return { ...result, url: url.href, accessedAt: new Date().toISOString() };
    } finally {
      reply.destroy();
    }
  }
  throw new Error('网页重定向次数过多。');
}
