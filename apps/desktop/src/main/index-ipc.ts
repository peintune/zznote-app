/**
 * index.* 的 IPC 处理器（RET-01）。
 *
 * 只做「转发到 worker + 结果整形」，检索逻辑全在 `@zznote/index`。
 * worker 未就绪时返回明确错误码，避免界面无限等待。
 */

import { ZZ_ERROR_CODES, ZzError, type IpcInput, type IpcOutput } from '@zznote/shared';

import { handleIpc } from './ipc';
import { indexClient } from './index-service';

/** 取 worker，未就绪则抛错（会被 IPC 网关转成 { ok:false, error }）。 */
function requireClient() {
  const client = indexClient();
  if (!client) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, '索引尚未就绪，请先打开笔记库');
  }
  return client;
}

export async function searchIndex(input: {
  query: string;
  limit?: number;
}): Promise<IpcOutput<'index.search'>> {
  const client = requireClient();
  const hits = await client.call('searchFiles', {
    query: input.query,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  return { hits: hits as IpcOutput<'index.search'>['hits'] };
}

export async function searchIndexNames(input: {
  query: string;
  limit?: number;
}): Promise<IpcOutput<'index.searchNames'>> {
  const client = requireClient();
  const files = await client.call('searchFileNames', {
    query: input.query,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  return { files: files as IpcOutput<'index.searchNames'>['files'] };
}

export async function listIndexPaths(input: {
  limit?: number;
}): Promise<IpcOutput<'index.listPaths'>> {
  const client = requireClient();
  const files = await client.call('listPaths', {
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  return { files: files as IpcOutput<'index.listPaths'>['files'] };
}

export async function indexStatus(): Promise<IpcOutput<'index.status'>> {
  const client = indexClient();
  if (!client) return { files: 0, chunks: 0, terms: 0, ready: false };

  const status = await client.call('status', {});
  return {
    files: status.files,
    chunks: status.chunks,
    terms: status.terms,
    ready: true,
  };
}

/** ED-05：反链（已链接 + 提到但没链接）。 */
export async function indexBacklinks(
  input: IpcInput<'index.backlinks'>,
): Promise<IpcOutput<'index.backlinks'>> {
  const client = requireClient();
  const result = await client.call('backlinks', {
    relPath: input.relPath,
    phrases: input.phrases,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  return { linked: result.linked, mentioned: result.mentioned };
}

/** ED-05：全库标签。 */
export async function indexAllTags(
  input: IpcInput<'index.allTags'>,
): Promise<IpcOutput<'index.allTags'>> {
  const client = requireClient();
  const tags = await client.call('allTags', {
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  return { tags };
}

/** ED-05：某个标签下的笔记。 */
export async function indexFilesByTag(
  input: IpcInput<'index.filesByTag'>,
): Promise<IpcOutput<'index.filesByTag'>> {
  const client = requireClient();
  const files = await client.call('filesByTag', {
    tag: input.tag,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  return { files };
}

/** ED-05：某篇笔记的标签。 */
export async function indexTagsOf(
  input: IpcInput<'index.tagsOf'>,
): Promise<IpcOutput<'index.tagsOf'>> {
  const client = requireClient();
  const tags = await client.call('tagsOf', { relPath: input.relPath });
  return { tags };
}

/**
 * 相关笔记（AI-07）。
 *
 * 关系只存在于索引里、不写进 Markdown：用户明确要求「不要人做双向链接」，
 * 所以这里只**算出**关系给界面展示，不产出任何链接语法（见 ADR 0059）。
 */
export async function indexRelated(
  input: IpcInput<'index.related'>,
): Promise<IpcOutput<'index.related'>> {
  const client = requireClient();
  const hits = await client.call('related', {
    relPath: input.relPath,
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
  // worker 返回的信号是联合类型，契约要求 `Record<string, unknown>`。
  return { hits: hits as IpcOutput<'index.related'>['hits'] };
}

/**
 * 供 main/index.ts 统一注册。
 *
 * 必须走 `handleIpc` 包一层：它负责入参校验、出参校验、错误转 `IpcResult`。
 * 直接返回业务结果会让 `registerIpc` 拿到裸对象，界面侧解析失败。
 */
export const indexHandlers = {
  'index.search': (raw: unknown) => handleIpc('index.search', raw, searchIndex),
  'index.searchNames': (raw: unknown) => handleIpc('index.searchNames', raw, searchIndexNames),
  'index.listPaths': (raw: unknown) => handleIpc('index.listPaths', raw, listIndexPaths),
  'index.status': (raw: unknown) => handleIpc('index.status', raw, indexStatus),
  'index.backlinks': (raw: unknown) => handleIpc('index.backlinks', raw, indexBacklinks),
  'index.allTags': (raw: unknown) => handleIpc('index.allTags', raw, indexAllTags),
  'index.filesByTag': (raw: unknown) => handleIpc('index.filesByTag', raw, indexFilesByTag),
  'index.tagsOf': (raw: unknown) => handleIpc('index.tagsOf', raw, indexTagsOf),
  'index.related': (raw: unknown) => handleIpc('index.related', raw, indexRelated),
};
