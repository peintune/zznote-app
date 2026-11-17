/**
 * Prompt 联合冒烟的运行器（AI-03）。
 *
 * 起一个假服务，`/judge/v1/chat/completions` 返回**故意不规整**的模型输出：
 * 带 ```json 围栏、前后夹废话、流式分片。这是真实模型最常见的形态，
 * 用它验证「渲染 → 调用 → 解析 → 形状检查」整条链路。
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

/** 模型会说的话：围栏 + 开场白 + 后置解释。 */
const MODEL_REPLY = [
  '好的，判定结果如下：\n\n',
  '```json\n{"items":[{"id":2,"score":0.92,"role":"answer"},',
  '{"id":3,"score":0.35,"role":"bridge"}],"sufficient":false,"missing":"握手失败的日志"}\n```\n\n',
  '以上，建议继续扩展 bridge 段落。',
];

function startServer() {
  const server = http.createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });

    // 把整段回复按字符数切片，模拟真实 SSE 分片。
    const text = MODEL_REPLY.join('');
    const size = 24;
    for (let offset = 0; offset < text.length; offset += size) {
      const slice = text.slice(offset, offset + size);
      response.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: slice } }] })}\n\n`,
      );
    }
    response.write(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`,
    );
    response.write('data: [DONE]\n\n');
    response.end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const outDir = mkdtempSync(path.join(os.tmpdir(), 'zz-prompt-smoke-'));
const outfile = path.join(outDir, 'smoke.mjs');

try {
  await build({
    entryPoints: [path.join(ROOT, 'packages/ai/scripts/smoke-prompt.ts')],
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
