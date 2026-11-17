/**
 * AI 调用层的真实 HTTP 冒烟（AI-01）。
 *
 * 单测用假 fetch 覆盖了协议细节，但有一类问题只在真实网络栈上出现：
 * SSE 分片的实际切分位置、`reader` 的背压行为、keep-alive 连接复用。
 * 所以这里起一个真实的 HTTP 服务（localhost，允许 http），走完整链路。
 *
 * 用 esbuild 打包后再跑（本仓源码用无扩展名 import，Node 直接跑不了 TS）。
 * 用法：`node scripts/smoke-ai.mjs`
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

/** 起一个假 AI 服务：`/ok` 正常流式，`/bad` 401。 */
function startServer() {
  const server = http.createServer((request, response) => {
    if (request.url === '/v1/chat/completions' && request.method === 'POST') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      // 故意把一片 JSON 拆成两次 write：真网络就是这么切的。
      response.write('data: {"choices":[{"index":0,"delta":{"content":"真实"');
      setTimeout(() => {
        response.write('}}]}\n\n');
        response.write(
          'data: {"choices":[{"index":0,"delta":{"content":"网络"},"finish_reason":"stop"}]}\n\n',
        );
        response.write('data: [DONE]\n\n');
        response.end();
      }, 10);
      return;
    }
    if (request.url === '/bad/v1/chat/completions') {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          error: { code: 'invalid_api_key', message: 'Incorrect API key: sk-leaked-secret' },
        }),
      );
      return;
    }
    response.writeHead(404).end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const outDir = mkdtempSync(path.join(os.tmpdir(), 'zz-ai-smoke-'));
const outfile = path.join(outDir, 'smoke.mjs');

try {
  await build({
    entryPoints: [path.join(ROOT, 'packages/ai/scripts/smoke-entry.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'warning',
  });

  const { server, port } = await startServer();
  const child = spawn(process.execPath, [outfile, String(port)], {
    stdio: 'inherit',
    env: process.env,
  });
  const code = await new Promise((resolve) => child.on('exit', resolve));
  server.close();
  process.exitCode = code ?? 1;
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
