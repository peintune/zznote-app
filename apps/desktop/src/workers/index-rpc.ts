/**
 * 索引 worker 的 RPC 协议（照 pasteguana history-worker 的「消息 ID + 请求/响应」模式）。
 * 只在主进程与可信 worker 之间使用，不经过 renderer；参数仍逐项校验，
 * 防止将来从 IPC 转发时把未校验的任意对象带进来。
 */
import type {
  BacklinkHit,
  FileSearchHit,
  IndexProgress,
  IndexerStatus,
  SearchHit,
} from '@zznote/index';
import type { VaultChange } from '@zznote/core';
import { ZZ_ERROR_CODES, ZzError, type ZzErrorCode } from '@zznote/shared';

export interface RpcParams {
  open: { vaultRoot: string };
  reindex: Record<string, never>;
  applyChanges: { changes: VaultChange[] };
  updateFile: { relPath: string };
  removeFile: { relPath: string };
  search: { query: string; limit?: number };
  searchFiles: { query: string; limit?: number };
  searchFileNames: { query: string; limit?: number };
  listPaths: { limit?: number };
  // ED-05：反链与标签。
  backlinks: { relPath: string; phrases: string[]; limit?: number };
  allTags: { limit?: number };
  filesByTag: { tag: string; limit?: number };
  tagsOf: { relPath: string };
  /** AI-07：相关笔记（不打分，打分在 worker 里注入 `findRelated`）。 */
  related: { relPath: string; title?: string; limit?: number };
  status: Record<string, never>;
  pause: Record<string, never>;
  resume: Record<string, never>;
  close: Record<string, never>;
}

export interface RpcResults {
  open: IndexerStatus;
  reindex: IndexProgress;
  applyChanges: { applied: number };
  updateFile: { indexed: boolean };
  removeFile: { removed: boolean };
  search: SearchHit[];
  searchFiles: FileSearchHit[];
  searchFileNames: { path: string; title: string }[];
  listPaths: { path: string; title: string }[];
  backlinks: {
    linked: { path: string; title: string; kind: string }[];
    mentioned: BacklinkHit[];
  };
  allTags: { tag: string; count: number }[];
  filesByTag: { path: string; title: string }[];
  tagsOf: string[];
  related: { path: string; title: string; score: number; signals: Record<string, unknown>[] }[];
  status: IndexerStatus;
  pause: { paused: true };
  resume: { paused: false };
  close: { closed: true };
}

export type IndexMethod = keyof RpcParams;

export type RpcRequest = {
  [M in IndexMethod]: { id: number; method: M; params: RpcParams[M] };
}[IndexMethod];

export interface RpcFailure {
  code: ZzErrorCode;
  message: string;
}

export type RpcResponse =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; error: RpcFailure };

export type RpcEvent =
  { event: 'progress'; payload: IndexProgress } | { event: 'error'; payload: RpcFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : '';
}

const CHANGE_TYPES = new Set(['add', 'change', 'unlink', 'addDir', 'unlinkDir']);

function isVaultChange(value: unknown): value is VaultChange {
  if (!isRecord(value)) return false;
  return (
    typeof value.type === 'string' &&
    CHANGE_TYPES.has(value.type) &&
    typeof value.relative === 'string' &&
    value.relative.length > 0
  );
}

function invalid(): never {
  throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, 'index worker request is invalid');
}

/** 逐方法校验入参；任何缺失/类型不符都返回 ZZ_INVALID_INPUT。 */
export function parseRequest(raw: unknown): RpcRequest {
  if (!isRecord(raw) || typeof raw.id !== 'number' || typeof raw.method !== 'string') invalid();
  const id: number = raw.id;
  const params = isRecord(raw.params) ? raw.params : {};
  switch (raw.method) {
    case 'open': {
      const vaultRoot = stringOf(params.vaultRoot);
      if (!vaultRoot) invalid();
      return { id, method: 'open', params: { vaultRoot } };
    }
    case 'applyChanges': {
      const changes = Array.isArray(params.changes) ? params.changes.filter(isVaultChange) : [];
      return { id, method: 'applyChanges', params: { changes } };
    }
    case 'updateFile':
    case 'removeFile': {
      const relPath = stringOf(params.relPath);
      if (!relPath) invalid();
      return { id, method: raw.method, params: { relPath } };
    }
    case 'search':
    case 'searchFiles':
    case 'searchFileNames': {
      const query = stringOf(params.query);
      if (!query) invalid();
      const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : undefined;
      // 三个方法的入参形状一致（query + 可选 limit），共用一段校验。
      return limit
        ? { id, method: raw.method, params: { query, limit } }
        : { id, method: raw.method, params: { query } };
    }
    case 'listPaths': {
      const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : undefined;
      return limit
        ? { id, method: 'listPaths', params: { limit } }
        : { id, method: 'listPaths', params: {} };
    }
    case 'backlinks': {
      const relPath = stringOf(params.relPath);
      if (!relPath) invalid();
      // 短语来自笔记的 title/aliases，由主进程传（索引侧不知道标题语义）。
      // 单个短语限长，避免拿超长串去做 `LIKE` 全表扫。
      const phrases = Array.isArray(params.phrases)
        ? params.phrases.filter(
            (item): item is string =>
              typeof item === 'string' && item.length > 0 && item.length <= 200,
          )
        : [];
      const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : undefined;
      return {
        id,
        method: 'backlinks',
        params: { relPath, phrases, ...(limit === undefined ? {} : { limit }) },
      };
    }
    case 'filesByTag': {
      const tag = stringOf(params.tag);
      if (!tag) invalid();
      const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : undefined;
      return {
        id,
        method: 'filesByTag',
        params: { tag, ...(limit === undefined ? {} : { limit }) },
      };
    }
    case 'tagsOf': {
      const relPath = stringOf(params.relPath);
      if (!relPath) invalid();
      return { id, method: 'tagsOf', params: { relPath } };
    }
    case 'related': {
      const relPath = stringOf(params.relPath);
      if (!relPath) invalid();
      const title = stringOf(params.title);
      const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : undefined;
      return {
        id,
        method: 'related',
        params: {
          relPath,
          ...(title === undefined ? {} : { title }),
          ...(limit === undefined ? {} : { limit }),
        },
      };
    }
    case 'allTags': {
      const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : undefined;
      return {
        id,
        method: 'allTags',
        params: limit === undefined ? {} : { limit },
      };
    }
    case 'reindex':
    case 'status':
    case 'pause':
    case 'resume':
    case 'close':
      return { id, method: raw.method, params: {} };
    default:
      throw new ZzError(ZZ_ERROR_CODES.ZZ_CHANNEL_NOT_FOUND, 'unknown index worker method');
  }
}

/** 错误里不带笔记路径、正文或堆栈（隐私规则 13）。 */
export function toRpcFailure(error: unknown): RpcFailure {
  if (error instanceof ZzError) return { code: error.code, message: error.message };
  return { code: ZZ_ERROR_CODES.ZZ_INDEX_FAILED, message: 'index worker operation failed' };
}

export function requestId(raw: unknown): number {
  return isRecord(raw) && typeof raw.id === 'number' ? raw.id : -1;
}

export function isRpcResponse(raw: unknown): raw is RpcResponse {
  if (!isRecord(raw) || typeof raw.id !== 'number' || typeof raw.ok !== 'boolean') return false;
  if (raw.ok) return 'result' in raw;
  const error = raw.error;
  return (
    isRecord(error) &&
    typeof error.code === 'string' &&
    error.code in ZZ_ERROR_CODES &&
    typeof error.message === 'string'
  );
}

export function isRpcEvent(raw: unknown): raw is RpcEvent {
  if (!isRecord(raw) || typeof raw.event !== 'string') return false;
  if (raw.event === 'progress') return isRecord(raw.payload);
  if (raw.event === 'error') {
    return isRecord(raw.payload) && typeof raw.payload.code === 'string';
  }
  return false;
}
