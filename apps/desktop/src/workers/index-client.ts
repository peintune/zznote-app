/**
 * 主进程侧的索引 worker 客户端：消息 ID 配对、超时、进度/错误事件、优雅终止。
 * 不暴露 Worker 原始对象给 renderer；renderer 将来的 index.* IPC 只调这里。
 */
import { Worker } from 'node:worker_threads';

import type { IndexProgress } from '@zznote/index';
import { ZZ_ERROR_CODES, ZzError, type ZzErrorCode } from '@zznote/shared';

import {
  isRpcEvent,
  isRpcResponse,
  type IndexMethod,
  type RpcFailure,
  type RpcParams,
  type RpcResults,
} from './index-rpc';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface IndexWorkerClient {
  call<M extends IndexMethod>(method: M, params: RpcParams[M]): Promise<RpcResults[M]>;
  onProgress(listener: (progress: IndexProgress) => void): () => void;
  onError(listener: (failure: RpcFailure) => void): () => void;
  terminate(): Promise<void>;
}

export function createIndexWorker(workerPath: string, timeoutMs = 180_000): IndexWorkerClient {
  const worker = new Worker(workerPath);
  const pending = new Map<number, Pending>();
  const progressListeners = new Set<(progress: IndexProgress) => void>();
  const errorListeners = new Set<(failure: RpcFailure) => void>();
  let nextId = 1;
  let terminated = false;

  const failAll = (code: ZzErrorCode, message: string): void => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new ZzError(code, message));
    }
    pending.clear();
  };

  worker.on('message', (raw: unknown) => {
    if (isRpcResponse(raw)) {
      const entry = pending.get(raw.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(raw.id);
      if (raw.ok) entry.resolve(raw.result);
      else entry.reject(new ZzError(raw.error.code, raw.error.message));
      return;
    }
    if (!isRpcEvent(raw)) return;
    if (raw.event === 'progress') {
      for (const listener of progressListeners) listener(raw.payload as IndexProgress);
    } else {
      for (const listener of errorListeners) listener(raw.payload as RpcFailure);
    }
  });
  worker.on('error', () => failAll(ZZ_ERROR_CODES.ZZ_INDEX_FAILED, 'index worker crashed'));
  worker.on('exit', () => failAll(ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE, 'index worker exited'));

  return {
    call<M extends IndexMethod>(method: M, params: RpcParams[M]): Promise<RpcResults[M]> {
      if (terminated) {
        return Promise.reject(
          new ZzError(ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE, 'index worker is terminated'),
        );
      }
      const id = nextId;
      nextId += 1;
      return new Promise<RpcResults[M]>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new ZzError(ZZ_ERROR_CODES.ZZ_INDEX_FAILED, 'index worker request timed out'));
        }, timeoutMs);
        pending.set(id, {
          resolve: (value) => resolve(value as RpcResults[M]),
          reject,
          timer,
        });
        worker.postMessage({ id, method, params });
      });
    },
    onProgress(listener) {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
    async terminate() {
      if (terminated) return;
      terminated = true;
      await worker.terminate();
      failAll(ZZ_ERROR_CODES.ZZ_INDEX_UNAVAILABLE, 'index worker is terminated');
    },
  };
}
