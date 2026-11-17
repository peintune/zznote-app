/**
 * 笔记库与文件操作的 IPC 契约（CORE-01 / CORE-02 / UI-03）。
 *
 * 从 `ipc.ts` 拆出来：vault.* 是通道最多的一组，加上 UI-03 的两个系统动作后
 * 主文件顶到了 400 行上限（AGENTS.md 硬性规则 15）。这里同时导出几个被
 * index.* 复用的基础 schema（`RelPath` / `FileEntrySchema`），避免重复定义。
 *
 * 所有路径都是**笔记库内相对路径**，主进程仍会经 `core.resolveInVault()`
 * 做一次 realpath 前缀检查——契约只校验形状，不校验越界（规则 3）。
 */

import { z } from 'zod';

/** 相对路径。上限 4096 与主流文件系统的单路径上限一致。 */
export const RelPath = z.string().max(4096);

/** 文件版本：打开时记下，保存时比对，用来发现外部修改。 */
export const FileVersionSchema = z
  .object({
    hash: z.string().length(64),
    mtimeMs: z.number(),
    size: z.number().int().nonnegative(),
  })
  .strict();

/** 笔记库状态。 */
export const VaultStateSchema = z
  .object({ id: z.string(), name: z.string(), root: z.string(), active: z.boolean() })
  .strict();

/** 目录项。 */
export const EntrySchema = z
  .object({
    path: z.string(),
    kind: z.enum(['file', 'directory']),
    size: z.number(),
    mtimeMs: z.number(),
  })
  .strict();

/** 文件名检索结果（`index.searchNames` / `listPaths` / `filesByTag` 共用）。 */
export const FileEntrySchema = z.object({ path: z.string(), title: z.string() });

const FrontmatterSchema = z
  .object({
    present: z.boolean(),
    yamlText: z.string(),
    body: z.string(),
    newline: z.enum(['\n', '\r\n']),
    data: z.record(z.string(), z.unknown()),
    known: z
      .object({
        id: z.string().optional(),
        title: z.string().optional(),
        tags: z.array(z.string()).optional(),
        aliases: z.array(z.string()).optional(),
        created: z.string().optional(),
        updated: z.string().optional(),
        source: z.string().optional(),
        summary: z.string().optional(),
      })
      .strict(),
  })
  .strict();

const LinkSchema = z
  .object({
    raw: z.string(),
    target: z.string(),
    heading: z.string().nullable(),
    display: z.string().nullable(),
    embed: z.boolean(),
    start: z.number(),
    end: z.number(),
  })
  .strict();

const TagSchema = z
  .object({
    raw: z.string(),
    tag: z.string(),
    start: z.number(),
    end: z.number(),
    source: z.enum(['body', 'frontmatter']),
  })
  .strict();

/** 一处引用改动（CORE-02）。 */
const ReferenceChangeSchema = z
  .object({ from: z.string(), to: z.string(), line: z.number().int().nonnegative() })
  .strict();

/** 一个文件的引用改动集合。 */
const ReferenceEditSchema = z
  .object({
    path: z.string(),
    before: z.string(),
    after: z.string(),
    count: z.number().int().nonnegative(),
    changes: z.array(ReferenceChangeSchema),
  })
  .strict();

export const VAULT_CONTRACTS = {
  'vault.list': {
    channel: 'vault.list',
    input: z.object({}).strict(),
    output: z.object({ vaults: z.array(VaultStateSchema) }).strict(),
  },
  'vault.open': {
    channel: 'vault.open',
    input: z.object({ root: z.string().min(1) }).strict(),
    output: VaultStateSchema,
  },
  'vault.create': {
    channel: 'vault.create',
    input: z
      .object({ root: z.string().min(1), name: z.string().min(1).max(200).optional() })
      .strict(),
    output: VaultStateSchema,
  },
  'vault.close': {
    channel: 'vault.close',
    input: z.object({ id: z.string().min(1) }).strict(),
    output: z.object({ vaults: z.array(VaultStateSchema) }).strict(),
  },
  'vault.use': {
    channel: 'vault.use',
    input: z.object({ id: z.string().min(1) }).strict(),
    output: VaultStateSchema,
  },
  'vault.readFile': {
    channel: 'vault.readFile',
    input: z.object({ relPath: RelPath }).strict(),
    output: z
      .object({
        content: z.string(),
        version: FileVersionSchema,
        frontmatter: FrontmatterSchema,
        links: z.array(LinkSchema),
        tags: z.array(TagSchema),
      })
      .strict(),
  },
  'vault.writeFile': {
    channel: 'vault.writeFile',
    input: z
      .object({
        relPath: RelPath,
        content: z.string(),
        expected: FileVersionSchema.nullable().optional(),
        force: z.boolean().optional(),
        preserveNewline: z.boolean().optional(),
      })
      .strict(),
    output: z.object({ version: FileVersionSchema }).strict(),
  },
  'vault.move': {
    channel: 'vault.move',
    input: z.object({ from: RelPath, to: RelPath, overwrite: z.boolean().optional() }).strict(),
    output: z.object({ from: z.string(), to: z.string() }).strict(),
  },
  'vault.deleteFile': {
    channel: 'vault.deleteFile',
    input: z.object({ relPath: RelPath }).strict(),
    output: z.object({ trashed: z.literal(true) }).strict(),
  },
  'vault.listFiles': {
    channel: 'vault.listFiles',
    input: z.object({ relPath: RelPath.optional() }).strict(),
    output: z.object({ entries: z.array(EntrySchema) }).strict(),
  },
  'vault.previewRename': {
    channel: 'vault.previewRename',
    input: z.object({ from: RelPath, to: RelPath }).strict(),
    output: z.object({ edits: z.array(ReferenceEditSchema) }).strict(),
  },
  'vault.renameWithRefs': {
    channel: 'vault.renameWithRefs',
    input: z.object({ from: RelPath, to: RelPath }).strict(),
    output: z
      .object({
        moved: z.object({ from: z.string(), to: z.string() }).strict(),
        edits: z.array(ReferenceEditSchema),
      })
      .strict(),
  },
  'vault.writeBinary': {
    channel: 'vault.writeBinary',
    input: z
      .object({
        relPath: RelPath,
        // 用 base64 传：IPC 走结构化克隆，Uint8Array 也能传，
        // 但 base64 在 zod 校验与日志里更可控，且体积差 < 1/3（图片是一次性写入）。
        base64: z.string().min(1),
      })
      .strict(),
    output: z.object({ relPath: z.string(), size: z.number().int().nonnegative() }).strict(),
  },
  'vault.mkdir': {
    channel: 'vault.mkdir',
    input: z.object({ relPath: RelPath }).strict(),
    output: z.object({ created: z.literal(true) }).strict(),
  },
  // UI-03：在系统文件管理器里定位/打开。两者都只接受**笔记库内**的相对路径，
  // 由主进程再走一次 core 的路径守卫，再交给 shell。
  'vault.revealInFolder': {
    channel: 'vault.revealInFolder',
    input: z.object({ relPath: RelPath }).strict(),
    output: z.object({ revealed: z.literal(true) }).strict(),
  },
  'vault.openExternalFile': {
    channel: 'vault.openExternalFile',
    input: z.object({ relPath: RelPath }).strict(),
    output: z.object({ opened: z.boolean() }).strict(),
  },
} as const;
