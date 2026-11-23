import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { protocol } from 'electron';

import { logger } from './logger';
import { vaultRoot } from './paths';

const SCHEME = 'zznote-file';
export const APP_URL = `${SCHEME}://app/index.html`;
const APP_ORIGIN = `${SCHEME}://app/`;
const PRESENTATION_CSP = [
  "default-src 'none'",
  'script-src zznote-file://presentation',
  "style-src 'unsafe-inline' zznote-file://presentation",
  'img-src data: blob:',
  'font-src data: blob:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  'frame-ancestors zznote-file://app',
].join('; ');

/** 01-architecture.md 的 CSP，额外收紧 object-src / base-uri / form-action。 */
const CSP = [
  "default-src 'self' zznote-file:",
  "script-src 'self'",
  "connect-src 'self'",
  "img-src 'self' zznote-file: data: blob: https:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.pdf': 'application/pdf',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

/** 必须在 app ready 之前调用，否则自定义协议无法使用 fetch 与相对路径。 */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);
}

/**
 * zznote-file://app/<相对路径>  应用自带静态资源（只读，来自构建产物）
 * zznote-file://vault/<相对路径> 笔记库文件（需要显式登记的笔记库根目录）
 */
export function registerFileProtocol(rendererDir: string): void {
  protocol.handle(SCHEME, async (request): Promise<Response> => {
    const raw = request.url;
    if (hasTraversal(raw)) return reject('路径越界');

    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return reject('URL 非法');
    }
    if (url.protocol !== `${SCHEME}:`) return reject('协议不匹配');

    if (url.hostname === 'app') return serve(rendererDir, url.pathname);
    if (
      url.hostname === 'presentation' &&
      (url.pathname === '/presentation.html' || url.pathname.startsWith('/assets/'))
    ) {
      return serve(rendererDir, url.pathname, true);
    }
    if (url.hostname === 'vault') {
      const root = vaultRoot();
      return root ? serve(root, url.pathname) : reject('未登记笔记库');
    }
    return reject('未知资源域');
  });
}

export function isAppUrl(raw: string): boolean {
  return raw.startsWith(APP_ORIGIN);
}

function hasTraversal(raw: string): boolean {
  // URL 会规范化 pathname 里的 ..，所以必须在解析前检查原始字符串（含编码形式）。
  // %2f 也要拒绝：编码的斜杠会让 URL 解析器跳过 .. 规范化，解码后才露出越界路径。
  if (/%2e|%2f|%5c/i.test(raw)) return true;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return true;
  }
  return /(?:^|[/\\])\.\.(?:[/\\]|$)/.test(decoded) || decoded.includes('\\');
}

async function serve(root: string, pathname: string, presentation = false): Promise<Response> {
  let relative: string;
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    return reject('路径编码非法');
  }
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(root + path.sep)) return reject('路径越界');

  const [rootReal, targetReal] = await Promise.all([
    realpath(root).catch(() => null),
    realpath(target).catch(() => null),
  ]);
  if (!rootReal || !targetReal) return notFound();
  // realpath 之后再做一次前缀检查，拒绝符号链接逃逸。
  if (targetReal !== rootReal && !targetReal.startsWith(rootReal + path.sep)) {
    return reject('符号链接越界');
  }

  const data = await readFile(target).catch(() => null);
  if (!data) return notFound();
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      'Content-Type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
      'Content-Security-Policy': presentation ? PRESENTATION_CSP : CSP,
      ...(presentation ? { 'Access-Control-Allow-Origin': 'null' } : {}),
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function reject(reason: string): Response {
  // 只记录原因，不记录请求 URL（里面可能有笔记库路径）。
  logger.warn(`[protocol] 拒绝资源请求：${reason}`);
  return new Response('Forbidden', {
    status: 403,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Security-Policy': CSP,
    },
  });
}

function notFound(): Response {
  return new Response('Not Found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
