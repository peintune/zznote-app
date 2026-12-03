import { CREDITS_CONTRACTS } from './credits-contracts';
import { BILLING_CONTRACTS } from './billing-contracts';
import { z } from 'zod';

import { IMPORT_EXPORT_CONTRACTS } from './import-contracts';
import { MCP_CONTRACTS } from './mcp-contracts';
import { NOTES_CONTRACTS } from './notes-contracts';
import { ACCOUNT_CONTRACTS } from './account-contracts';
import { AI_CONTRACTS } from './ai-contracts';
import { ASSISTANT_WINDOW_CONTRACTS } from './assistant-window-contracts';
import { CONVERSATION_CONTRACTS } from './conversation-contracts';
import { FEEDBACK_CONTRACTS } from './feedback-contracts';
import { LEGAL_CONTRACTS } from './legal-contracts';
import { UPDATE_CONTRACTS } from './update-contracts';
import { TELEMETRY_CONTRACTS } from './telemetry-contracts';
import { FileEntrySchema, RelPath, VAULT_CONTRACTS } from './vault-contracts';

import type { ZzErrorPayload } from './errors';

/**
 * 唯一的 IPC 通道登记表：{ channel, input: zodSchema, output: zodSchema }。
 * preload 按它生成 window.zz，主进程按它校验入参和出参（01-architecture.md）。
 *
 * 通道多到会顶破单文件行数上限，所以按领域拆成 `*-contracts.ts`，
 * 这里只做汇总与 `app.*`。vault.* 在 `vault-contracts.ts`。
 */

/** 高亮区间。 */
const RangeSchema = z
  .object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() })
  .strict();

/** 片段：文本 + 高亮区间 + 标题路径。 */
const SnippetSchema = z
  .object({ text: z.string(), ranges: z.array(RangeSchema), headingPath: z.string() })
  .strict();

/** 文件级检索命中（RET-01）。 */
const FileSearchHitSchema = z
  .object({
    path: z.string(),
    title: z.string(),
    hits: z.number().int().nonnegative(),
    best: z
      .object({
        path: z.string(),
        title: z.string(),
        chunkId: z.number().int(),
        headingPath: z.string(),
        text: z.string(),
        score: z.number(),
      })
      .strict(),
    snippets: z.array(SnippetSchema),
    boost: z.number(),
    score: z.number(),
  })
  .strict();

export const IpcContracts = {
  ...IMPORT_EXPORT_CONTRACTS,
  ...NOTES_CONTRACTS,
  ...MCP_CONTRACTS,
  ...TELEMETRY_CONTRACTS,
  ...ACCOUNT_CONTRACTS,
  ...BILLING_CONTRACTS,
  ...CREDITS_CONTRACTS,
  ...UPDATE_CONTRACTS,
  ...LEGAL_CONTRACTS,
  ...FEEDBACK_CONTRACTS,
  ...AI_CONTRACTS,
  ...ASSISTANT_WINDOW_CONTRACTS,
  ...CONVERSATION_CONTRACTS,
  ...VAULT_CONTRACTS,

  'app.getInfo': {
    channel: 'app.getInfo',
    input: z.object({}).strict(),
    output: z
      .object({
        product: z.string(),
        version: z.string(),
        platform: z.string(),
        electron: z.string(),
        node: z.string(),
      })
      .strict(),
  },
  'app.echo': {
    channel: 'app.echo',
    input: z.object({ message: z.string().min(1).max(200) }).strict(),
    output: z.object({ message: z.string() }).strict(),
  },
  // UI-01：目录选择必须走主进程 dialog，renderer 拿不到 Node 也不能自己弹框。
  'app.pickSavePath': {
    channel: 'app.pickSavePath',
    input: z
      .object({
        title: z.string().max(200),
        defaultName: z.string().max(260),
        /** 过滤串，如 `[{ name: 'Markdown', extensions: ['zip'] }]`。 */
        filters: z
          .array(z.object({ name: z.string(), extensions: z.array(z.string()) }).strict())
          .max(8),
      })
      .strict(),
    output: z.object({ path: z.string().nullable() }).strict(),
  },
  'app.openExternal': {
    channel: 'app.openExternal',
    input: z.object({ url: z.string().max(2048) }).strict(),
    // 只回报是否已打开，不回显 URL（避免把地址带进日志）。
    output: z.object({ opened: z.boolean() }).strict(),
  },
  'app.pickDirectory': {
    channel: 'app.pickDirectory',
    input: z.object({ title: z.string().max(200).optional() }).strict(),
    output: z.object({ path: z.string().nullable() }).strict(),
  },
  // RET-01：检索。索引在 worker 线程里，这里只做转发与契约校验。
  'index.search': {
    channel: 'index.search',
    input: z
      .object({
        query: z.string().min(1).max(500),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    output: z.object({ hits: z.array(FileSearchHitSchema) }).strict(),
  },
  'index.searchNames': {
    channel: 'index.searchNames',
    input: z
      .object({
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    output: z.object({ files: z.array(FileEntrySchema) }).strict(),
  },
  'index.listPaths': {
    channel: 'index.listPaths',
    input: z.object({ limit: z.number().int().min(1).max(2000).optional() }).strict(),
    output: z.object({ files: z.array(FileEntrySchema) }).strict(),
  },
  'index.status': {
    channel: 'index.status',
    input: z.object({}).strict(),
    output: z
      .object({
        files: z.number().int().nonnegative(),
        chunks: z.number().int().nonnegative(),
        terms: z.number().int().nonnegative(),
        ready: z.boolean(),
      })
      .strict(),
  },

  // ED-05：双链与标签。反链 = 已链接（`links` 表）+ 提到了但没链接（`chunks` 扫描）。
  'index.backlinks': {
    channel: 'index.backlinks',
    input: z
      .object({
        relPath: RelPath,
        // 目标笔记的标题与别名：索引侧不知道「标题」这个语义，由 renderer 传。
        phrases: z.array(z.string().min(1).max(200)).max(20),
        limit: z.number().int().min(1).max(1000).optional(),
      })
      .strict(),
    output: z
      .object({
        linked: z.array(
          z.object({ path: z.string(), title: z.string(), kind: z.string() }).strict(),
        ),
        mentioned: z.array(
          z
            .object({
              path: z.string(),
              phrase: z.string(),
              line: z.number().int().nonnegative(),
              text: z.string(),
              kind: z.enum(['link', 'text']),
            })
            .strict(),
        ),
      })
      .strict(),
  },
  'index.allTags': {
    channel: 'index.allTags',
    input: z.object({ limit: z.number().int().min(1).max(2000).optional() }).strict(),
    output: z
      .object({
        tags: z.array(
          z.object({ tag: z.string(), count: z.number().int().nonnegative() }).strict(),
        ),
      })
      .strict(),
  },
  'index.filesByTag': {
    channel: 'index.filesByTag',
    input: z
      .object({
        tag: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(1000).optional(),
      })
      .strict(),
    output: z.object({ files: z.array(FileEntrySchema) }).strict(),
  },
  'index.tagsOf': {
    channel: 'index.tagsOf',
    input: z.object({ relPath: RelPath }).strict(),
    output: z.object({ tags: z.array(z.string()) }).strict(),
  },
  /*
    相关笔记（AI-07）。
    关系**只存在于索引里**，不写进 Markdown——这是产品决定（见 ADR 0059）：
    用户明确不要「手写双向链接」，关系应当被算出来而不是被写出来。
  */
  'index.related': {
    channel: 'index.related',
    input: z
      .object({
        relPath: RelPath,
        title: z.string().max(200).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .strict(),
    output: z
      .object({
        hits: z.array(
          z
            .object({
              path: z.string(),
              title: z.string(),
              score: z.number(),
              /** 命中信号，界面用来显示「为什么推荐」。 */
              signals: z.array(z.record(z.string(), z.unknown())),
            })
            .strict(),
        ),
      })
      .strict(),
  },
} as const;

export type IpcChannel = keyof typeof IpcContracts;
export type IpcInput<C extends IpcChannel> = z.infer<(typeof IpcContracts)[C]['input']>;
export type IpcOutput<C extends IpcChannel> = z.infer<(typeof IpcContracts)[C]['output']>;

/** 跨进程的统一结果：错误不抛异常，转成 { code, message } 交给界面。 */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: ZzErrorPayload };

export const IPC_CHANNELS = Object.keys(IpcContracts) as IpcChannel[];
