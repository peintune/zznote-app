import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createIndexWorker, type IndexWorkerClient } from '../src/workers/index-client';
import {
  isRpcEvent,
  isRpcResponse,
  parseRequest,
  requestId,
  toRpcFailure,
} from '../src/workers/index-rpc';
import { ZzError, ZZ_ERROR_CODES } from '@zznote/shared';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { build } = require('esbuild') as {
  build(options: Record<string, unknown>): Promise<void>;
};

let work = '';
let bundle = '';
let client: IndexWorkerClient | undefined;

beforeAll(async () => {
  work = mkdtempSync(path.join(os.tmpdir(), 'zz-rpc-'));
  bundle = path.join(work, 'index-worker.cjs');
  await build({
    entryPoints: [path.join(desktopRoot, 'src/workers/index-worker.ts')],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
  });
});

afterAll(async () => {
  await client?.terminate();
  rmSync(work, { recursive: true, force: true });
});

describe('worker RPC 协议校验', () => {
  it('每个方法都能解析，未知方法返回 ZZ_CHANNEL_NOT_FOUND', () => {
    expect(parseRequest({ id: 1, method: 'open', params: { vaultRoot: '/v' } })).toEqual({
      id: 1,
      method: 'open',
      params: { vaultRoot: '/v' },
    });
    expect(parseRequest({ id: 2, method: 'search', params: { query: 'a', limit: 3 } })).toEqual({
      id: 2,
      method: 'search',
      params: { query: 'a', limit: 3 },
    });
    expect(
      parseRequest({
        id: 3,
        method: 'applyChanges',
        params: {
          changes: [
            { type: 'add', relative: 'a.md' },
            { type: 'nope', relative: 'b.md' },
          ],
        },
      }),
    ).toEqual({
      id: 3,
      method: 'applyChanges',
      params: { changes: [{ type: 'add', relative: 'a.md' }] },
    });
    for (const method of ['reindex', 'status', 'pause', 'resume', 'close']) {
      expect(parseRequest({ id: 9, method, params: {} }).method).toBe(method);
    }
    expect(parseRequest({ id: 4, method: 'updateFile', params: { relPath: 'a.md' } }).method).toBe(
      'updateFile',
    );
    expect(parseRequest({ id: 5, method: 'removeFile', params: { relPath: 'a.md' } }).method).toBe(
      'removeFile',
    );
    expect(() => parseRequest({ id: 6, method: 'unknown', params: {} })).toThrowError(
      /unknown index worker method/,
    );
  });

  it('非法入参一律 ZZ_INVALID_INPUT，且不会把原始对象带进 worker', () => {
    for (const raw of [
      null,
      { id: 'x', method: 'open', params: {} },
      { id: 1, method: 'open', params: {} },
      { id: 1, method: 'search', params: {} },
      { id: 1, method: 'updateFile', params: { relPath: 123 } },
    ]) {
      expect(() => parseRequest(raw)).toThrowError(ZzError);
    }
    try {
      parseRequest({ id: 1, method: 'open', params: {} });
      expect.unreachable('非法入参应当抛错');
    } catch (error) {
      expect((error as ZzError).code).toBe(ZZ_ERROR_CODES.ZZ_INVALID_INPUT);
    }
  });

  it('响应与事件的类型守卫、错误码收敛', () => {
    expect(requestId({ id: 7, method: 'status' })).toBe(7);
    expect(requestId(null)).toBe(-1);
    expect(isRpcResponse({ id: 1, ok: true, result: null })).toBe(true);
    expect(
      isRpcResponse({ id: 1, ok: false, error: { code: 'ZZ_INDEX_FAILED', message: 'x' } }),
    ).toBe(true);
    expect(isRpcResponse({ id: 1, ok: false, error: { code: 'NOPE', message: 'x' } })).toBe(false);
    expect(isRpcResponse({ id: 1, ok: 'yes' })).toBe(false);
    expect(isRpcEvent({ event: 'progress', payload: { phase: 'done' } })).toBe(true);
    expect(isRpcEvent({ event: 'error', payload: { code: 'ZZ_INDEX_FAILED' } })).toBe(true);
    expect(isRpcEvent({ event: 'unknown', payload: {} })).toBe(false);
    expect(toRpcFailure(new ZzError(ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE, 'x'))).toEqual({
      code: 'ZZ_INDEX_UNAVAILABLE',
      message: 'x',
    });
    expect(toRpcFailure(new Error('path /secret leaked'))).toEqual({
      code: 'ZZ_INDEX_FAILED',
      message: 'index worker operation failed',
    });
  });
});

describe('worker 客户端全链路', () => {
  it('open → reindex → search → 增量 → status → close，进度事件可达', async () => {
    const vault = path.join(work, 'vault');
    mkdirSync(vault, { recursive: true });
    writeFileSync(path.join(vault, 'note.md'), '# 标题\n\n量子计算与知识图谱。\n');
    client = createIndexWorker(bundle, 30_000);
    const progress: string[] = [];
    const off = client.onProgress((value) => progress.push(value.phase));

    await expect(client.call('status', {})).rejects.toMatchObject({
      code: ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE,
    });

    const opened = await client.call('open', { vaultRoot: vault });
    expect(opened.files).toBe(0);
    expect(opened.rebuilt).toBe(true);
    const done = await client.call('reindex', {});
    expect(done.phase).toBe('done');
    expect(done.indexed).toBe(1);
    expect(progress).toContain('done');
    expect((await client.call('search', { query: '量子计算' }))[0]?.path).toBe('note.md');

    writeFileSync(path.join(vault, 'note.md'), '# 标题\n\nBM25 与 FTS5 检索。\n');
    expect(await client.call('updateFile', { relPath: 'note.md' })).toEqual({ indexed: true });
    expect(await client.call('search', { query: '量子计算' })).toEqual([]);
    expect((await client.call('search', { query: 'BM25' }))[0]?.path).toBe('note.md');

    expect(
      await client.call('applyChanges', { changes: [{ type: 'add', relative: 'none.md' }] }),
    ).toEqual({
      applied: 1,
    });
    expect(await client.call('pause', {})).toEqual({ paused: true });
    expect(await client.call('resume', {})).toEqual({ paused: false });
    expect((await client.call('status', {})).files).toBe(1);
    expect(await client.call('removeFile', { relPath: 'note.md' })).toEqual({ removed: true });
    expect((await client.call('status', {})).files).toBe(0);
    expect(await client.call('close', {})).toEqual({ closed: true });
    off();
    const terminated = client;
    await terminated.terminate();
    client = undefined;
    await expect(terminated.call('status', {})).rejects.toMatchObject({
      code: ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE,
    });
  });
});
