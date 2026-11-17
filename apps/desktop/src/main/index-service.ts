/**
 * 主进程侧的索引服务：一个笔记库对应一个 worker，订阅 core.watchVault() 投递增量。
 * ADR 0011 把「IDX-01 订阅 watchVault()」列为后续接线，这里落地。
 * 日志只记事件与计数，不记路径、正文或搜索词（规则 13）。
 */
import path from 'node:path';

import { watchVault, type VaultWatcher } from '@zznote/core';

import { createIndexWorker, type IndexWorkerClient } from '../workers/index-client';
import { logger } from './logger';

let client: IndexWorkerClient | undefined;
let watcher: VaultWatcher | undefined;
let currentRoot: string | undefined;
let offProgress: (() => void) | undefined;
let offError: (() => void) | undefined;
let chain: Promise<void> = Promise.resolve();

/** build.mjs 把 worker 打到 dist/workers/index-worker.cjs。 */
export function indexWorkerFile(): string {
  return path.join(__dirname, '..', 'workers', 'index-worker.cjs');
}

async function stop(): Promise<void> {
  offProgress?.();
  offError?.();
  offProgress = undefined;
  offError = undefined;
  const closingWatcher = watcher;
  watcher = undefined;
  if (closingWatcher) await closingWatcher.close();
  const closingClient = client;
  client = undefined;
  currentRoot = undefined;
  if (closingClient) await closingClient.terminate();
}

async function start(root: string): Promise<void> {
  await stop();
  currentRoot = root;
  const worker = createIndexWorker(indexWorkerFile());
  client = worker;
  offProgress = worker.onProgress((progress) => {
    if (progress.phase === 'done' || progress.phase === 'paused') {
      logger.info(
        `[index] ${progress.phase} ${progress.processed}/${progress.total} indexed=${progress.indexed}`,
      );
    }
  });
  offError = worker.onError((failure) => logger.warn(`[index] worker error: ${failure.code}`));
  try {
    await worker.call('open', { vaultRoot: root });
    const watch = watchVault(
      root,
      (changes) => {
        void worker
          .call('applyChanges', { changes })
          .catch(() => logger.warn('[index] incremental update failed'));
      },
      { onError: () => logger.warn('[index] vault watcher failed') },
    );
    await watch.ready();
    watcher = watch;
    void worker.call('reindex', {}).catch(() => logger.warn('[index] full reindex failed'));
  } catch {
    logger.warn('[index] worker start failed');
    await stop();
  }
}

/** 笔记库打开/切换/关闭后调用；串行执行，避免并发创建多个 worker。 */
export function onActiveVaultChanged(root: string | undefined): Promise<void> {
  const task = async (): Promise<void> => {
    if (root === currentRoot) return;
    try {
      if (root) await start(root);
      else await stop();
    } catch {
      logger.warn('[index] service switch failed');
    }
  };
  chain = chain.then(task, task);
  return chain;
}

export function startIndexService(root: string): Promise<void> {
  return onActiveVaultChanged(root);
}

/**
 * 当前 worker 是否就绪。
 *
 * 检索入口在 worker 未启动时必须给出明确错误，而不是挂起——
 * 用户在「还没打开笔记库」时按 Cmd+P 是很常见的操作。
 */
export function hasIndexWorker(): boolean {
  return client !== undefined;
}

/** 取当前 worker 客户端；未就绪时返回 undefined，由调用方转成错误。 */
export function indexClient(): IndexWorkerClient | undefined {
  return client;
}

export async function stopIndexService(): Promise<void> {
  chain = chain.then(async () => {
    await stop();
  });
  await chain;
}
