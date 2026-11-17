import { once } from 'node:events';
import path from 'node:path';

import { watch } from 'chokidar';

import { toVaultRelative } from './paths';
import type { VaultChange, VaultChangeType } from './types';

const CHANGE_TYPES = new Set<VaultChangeType>(['add', 'change', 'unlink', 'addDir', 'unlinkDir']);

/** 手册 03：忽略 .zznote、.git、node_modules 和所有点开头目录。 */
export function isIgnored(root: string, absolute: string): boolean {
  const relative = path.relative(root, absolute);
  if (relative === '' || relative.startsWith('..')) return false;
  return relative
    .split(path.sep)
    .some((segment) => segment === 'node_modules' || segment.startsWith('.'));
}

export interface VaultWatcher {
  /** 等待 chokidar 完成初始扫描，测试与首次建索引前应先 await。 */
  ready(): Promise<void>;
  close(): Promise<void>;
}

export interface WatchOptions {
  /** 合并同一路径事件的窗口，默认 500ms（手册 03）。 */
  debounceMs?: number;
  onError?: (error: unknown) => void;
}

/**
 * 监听笔记库变化并防抖投递。索引 worker 的接入由 IDX-01 完成，
 * 这里只负责把绝对路径换成 / 分隔的相对路径。
 */
export function watchVault(
  root: string,
  onChange: (changes: VaultChange[]) => void,
  options: WatchOptions = {},
): VaultWatcher {
  const debounceMs = options.debounceMs ?? 500;
  const watcher = watch(path.resolve(root), {
    ignoreInitial: true,
    ignored: (candidate) => isIgnored(root, candidate),
    awaitWriteFinish: { stabilityThreshold: debounceMs, pollInterval: 50 },
  });

  const pending = new Map<string, VaultChangeType>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    timer = undefined;
    if (pending.size === 0) return;
    const changes = [...pending].map(([relative, type]) => ({ relative, type }));
    pending.clear();
    onChange(changes);
  };

  watcher.on('all', (event, changed) => {
    if (!CHANGE_TYPES.has(event as VaultChangeType)) return;
    pending.set(toVaultRelative(root, changed), event as VaultChangeType);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  });
  watcher.on('error', (error) => options.onError?.(error));

  return {
    async ready(): Promise<void> {
      if (watcher.readyEmitted) return;
      await once(watcher, 'ready');
    },
    async close(): Promise<void> {
      if (timer) clearTimeout(timer);
      pending.clear();
      await watcher.close();
    },
  };
}
