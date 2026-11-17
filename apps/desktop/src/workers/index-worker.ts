/**
 * 索引 worker 入口。由 esbuild 打成 dist/workers/index-worker.cjs，
 * 主进程用 node:worker_threads 启动；数据库只在这个线程里打开（手册 01）。
 */
import { parentPort } from 'node:worker_threads';

import { findRelated } from '@zznote/ai';
import { VaultIndexer } from '@zznote/index';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import {
  parseRequest,
  requestId,
  toRpcFailure,
  type RpcEvent,
  type RpcRequest,
  type RpcResponse,
} from './index-rpc';

const port = parentPort;
if (!port) throw new Error('index worker must be started as a worker thread');

let indexer: VaultIndexer | undefined;
let queue: Promise<void> = Promise.resolve();

function post(message: RpcResponse | RpcEvent): void {
  port?.postMessage(message);
}

function requireIndexer(): VaultIndexer {
  if (!indexer) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE, 'index worker is not open');
  }
  return indexer;
}

async function dispatch(request: RpcRequest): Promise<unknown> {
  switch (request.method) {
    case 'open': {
      indexer?.close();
      indexer = new VaultIndexer({
        vaultRoot: request.params.vaultRoot,
        onProgress: (payload) => post({ event: 'progress', payload }),
        onError: (error) => post({ event: 'error', payload: toRpcFailure(error) }),
      });
      await indexer.open();
      return indexer.peekStatus();
    }
    case 'reindex':
      return requireIndexer().reindexAll();
    case 'applyChanges': {
      await requireIndexer().applyChanges(request.params.changes);
      return { applied: request.params.changes.length };
    }
    case 'updateFile':
      return { indexed: await requireIndexer().updateFile(request.params.relPath) };
    case 'removeFile':
      return { removed: await requireIndexer().removeFile(request.params.relPath) };
    case 'search':
      return requireIndexer().search(request.params.query, request.params.limit ?? 20);
    case 'searchFiles':
      return requireIndexer().searchFiles(request.params.query, request.params.limit ?? 30);
    case 'searchFileNames':
      return requireIndexer().searchFileNames(request.params.query, request.params.limit ?? 20);
    case 'listPaths':
      return requireIndexer().listPaths(request.params.limit ?? 500);
    case 'backlinks':
      return requireIndexer().backlinks(
        request.params.relPath,
        request.params.phrases,
        request.params.limit ?? 200,
      );
    case 'allTags':
      return requireIndexer().allTags(request.params.limit ?? 500);
    case 'filesByTag':
      return requireIndexer().filesByTag(request.params.tag, request.params.limit ?? 200);
    case 'tagsOf':
      return requireIndexer().tagsOf(request.params.relPath);
    /*
      相关笔记（AI-07）。
      打分函数 `findRelated` 在 `@zznote/ai`，而 `@zznote/index` 不能依赖它
      （依赖方向 shared ← core ← index），所以在这一层注入。
    */
    case 'related':
      return requireIndexer().related(
        request.params.relPath,
        request.params.title ?? '',
        findRelated,
        request.params.limit ?? 10,
      );
    case 'status':
      return requireIndexer().status();
    case 'pause':
      requireIndexer().pause();
      return { paused: true as const };
    case 'resume':
      requireIndexer().resume();
      return { paused: false as const };
    case 'close':
      indexer?.close();
      indexer = undefined;
      return { closed: true as const };
  }
}

// 串行执行，避免 reindex 与 applyChanges 并发写同一个 SQLite 连接。
port.on('message', (raw: unknown) => {
  const id = requestId(raw);
  queue = queue.then(async () => {
    try {
      const result = await dispatch(parseRequest(raw));
      post({ id, ok: true, result });
    } catch (error) {
      post({ id, ok: false, error: toRpcFailure(error) });
    }
  });
});
