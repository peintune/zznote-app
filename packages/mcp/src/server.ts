/**
 * MCP Server 的接线（MCP-01）。
 *
 * 只做三件事：
 * 1. 把 `tools.ts` 里的纯函数注册成 MCP 工具（zod schema + description）；
 * 2. 把结果包成 `{ content: [{ type: 'text', text }] }`；
 * 3. 把异常转成 `isError: true` 的工具结果（而不是让 JSON-RPC 层崩掉——
 *    客户端看到「工具报错」能自己决定要不要换参数重试，连接断了就只能重连）。
 *
 * 工具的业务逻辑全在 `tools.ts`，这里不含任何判断，因此不需要单测 SQL/范围逻辑——
 * 那些在 `tools.test.ts` 里测。
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { McpToolError, readNote, searchNotes, truncate, type ToolContext } from './tools';
import { addToInbox, appendToNote, createNote, updateNote } from './tools-write';
import { expandTerms, getLinks, getRecent, listNotes, listTags } from './tools-read';

/** 把任意结果序列化成工具返回。 */
function textResult(value: unknown): { content: { type: 'text'; text: string }[] } {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: 'text', text: truncate(text).text }] };
}

/** 把异常转成工具错误结果（保留可读原因，不打堆栈）。 */
function errorResult(error: unknown): {
  content: { type: 'text'; text: string }[];
  isError: true;
} {
  const message =
    error instanceof McpToolError
      ? error.message
      : error instanceof Error
        ? // 只给 message：堆栈里有本地绝对路径（隐私规则 13）。
          error.message
        : String(error);
  return { content: [{ type: 'text', text: `错误：${message}` }], isError: true };
}

/** 包装一个 handler：统一 try/catch 与序列化。 */
function wrap<Args>(
  handler: (args: Args) => Promise<unknown>,
): (args: Args) => Promise<ReturnType<typeof textResult> | ReturnType<typeof errorResult>> {
  return async (args: Args) => {
    try {
      return textResult(await handler(args));
    } catch (error) {
      return errorResult(error);
    }
  };
}

/**
 * 建一个已注册全部只读工具的 MCP server。
 *
 * 不 `connect()`：传输层由调用方给（stdio 或测试里的 in-memory pair），
 * 这样同一个工厂能同时被真实入口和集成测试使用。
 */
export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: 'zznote', version: '1.0.0' });

  server.registerTool(
    'search_notes',
    {
      title: '搜索笔记',
      description:
        '按关键词搜索笔记库，返回文件级命中（路径、标题、片段、分数）。' +
        '不调用大模型。需要多跳检索时，配合 expand_terms + read_note 由你自己判断下一跳，' +
        '这样不消耗用户额度，效果通常也更好。',
      inputSchema: {
        query: z.string().min(1).max(500).describe('搜索词'),
        folder: z.string().max(1024).optional().describe('只在这个目录下搜'),
        tags: z.array(z.string().max(200)).optional().describe('要求同时带这些标签'),
        limit: z.number().int().min(1).max(50).optional().describe('返回条数，默认 10'),
      },
      annotations: { readOnlyHint: true },
    },
    wrap((args: { query: string; folder?: string; tags?: string[]; limit?: number }) =>
      searchNotes(ctx, args),
    ),
  );

  server.registerTool(
    'read_note',
    {
      title: '读笔记',
      description:
        '读一篇笔记的 Markdown 原文与 frontmatter。可以只读某个标题下的内容（heading），' +
        '或指定行范围（start_line/end_line）。单次返回最多约 2 万字符。',
      inputSchema: {
        path: z.string().min(1).max(4096).describe('笔记库内相对路径'),
        heading: z.string().max(200).optional().describe('只读这个标题下的内容'),
        start_line: z.number().int().min(1).optional(),
        end_line: z.number().int().min(1).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap((args: { path: string; heading?: string; start_line?: number; end_line?: number }) =>
      readNote(ctx, args),
    ),
  );

  server.registerTool(
    'list_notes',
    {
      title: '列出笔记',
      description:
        '列出笔记（默认只列一层，recursive 可递归）。按名称或修改时间排序，用 cursor 分页。',
      inputSchema: {
        folder: z.string().max(1024).optional().describe('目录，留空为库根'),
        recursive: z.boolean().optional(),
        sort: z.enum(['name', 'modified']).optional(),
        cursor: z.string().max(20).optional().describe('上一页返回的 nextCursor'),
        limit: z.number().int().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(
      (args: {
        folder?: string;
        recursive?: boolean;
        sort?: 'name' | 'modified';
        cursor?: string;
        limit?: number;
      }) => listNotes(ctx, args),
    ),
  );

  server.registerTool(
    'get_links',
    {
      title: '看链接',
      description:
        '拿一篇笔记的三种关系：出链（它指向谁）、反链（谁链接了它）、' +
        '以及「提到了标题但没写成链接」的地方。',
      inputSchema: { path: z.string().min(1).max(4096) },
      annotations: { readOnlyHint: true },
    },
    wrap((args: { path: string }) => getLinks(ctx, args)),
  );

  server.registerTool(
    'list_tags',
    {
      title: '列出标签',
      description: '列出笔记库里所有标签及各自的笔记数。',
      inputSchema: { limit: z.number().int().min(1).max(2000).optional() },
      annotations: { readOnlyHint: true },
    },
    wrap((args: { limit?: number }) => listTags(ctx, args)),
  );

  server.registerTool(
    'get_recent',
    {
      title: '最近修改',
      description: '最近 N 天内修改过的笔记，按修改时间倒序。',
      inputSchema: {
        days: z.number().int().min(1).max(365).optional().describe('默认 7'),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap((args: { days?: number; limit?: number }) => getRecent(ctx, args)),
  );

  server.registerTool(
    'expand_terms',
    {
      title: '扩展检索词',
      description:
        '给几篇已知笔记，返回「扩展词 + 同标签邻居」，用于你自己做多跳检索。' +
        '这里不调用大模型——由你（调用方的模型）判断哪些邻居值得继续读。',
      inputSchema: {
        paths: z.array(z.string().max(4096)).min(1).max(20),
        exclude_terms: z.array(z.string().max(200)).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap((args: { paths: string[]; exclude_terms?: string[] }) => expandTerms(ctx, args)),
  );

  // ── 写工具（MCP-02）──
  //
  // 只读模式下这些工具**仍然注册**（否则 MCP 客户端在切换模式后要重连），
  // 但调用时由 `requireWritable` 拒绝并给出明确原因。
  server.registerTool(
    'create_note',
    {
      title: '新建笔记',
      description: '创建一篇新笔记。若文件已存在会报错（不会覆盖）。需要读写权限。',
      inputSchema: {
        path: z.string().max(4096).describe('相对路径，必须以 .md 结尾'),
        content: z.string().max(200_000),
        frontmatter: z.record(z.string(), z.string()).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    wrap((args: { path: string; content: string; frontmatter?: Record<string, string> }) =>
      createNote(ctx, args),
    ),
  );

  server.registerTool(
    'append_to_note',
    {
      title: '追加内容',
      description: '追加到笔记末尾；给了 heading 就追加到那个标题的小节末尾。需要读写权限。',
      inputSchema: {
        path: z.string().max(4096),
        content: z.string().min(1).max(200_000),
        heading: z.string().max(200).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    wrap((args: { path: string; content: string; heading?: string }) => appendToNote(ctx, args)),
  );

  server.registerTool(
    'update_note',
    {
      title: '修改笔记',
      description:
        '精确片段替换：old_text 必须在笔记里**唯一**出现。' +
        '不提供整篇覆盖——那样会用旧内容盖掉用户的编辑。需要读写权限。',
      inputSchema: {
        path: z.string().max(4096),
        old_text: z.string().min(1).max(10_000),
        new_text: z.string().max(10_000),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    wrap((args: { path: string; old_text: string; new_text: string }) => updateNote(ctx, args)),
  );

  server.registerTool(
    'add_to_inbox',
    {
      title: '记入收集箱',
      description: '把一条想法追加到今天的收集箱。需要读写权限。',
      inputSchema: {
        content: z.string().min(1).max(10_000),
        source: z.string().max(200).optional().describe('来源说明（如某个 URL）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    wrap((args: { content: string; source?: string }) => addToInbox(ctx, args)),
  );

  return server;
}

/** 工具名清单（测试与设置页展示用）。 */
export const READONLY_TOOLS = [
  'search_notes',
  'read_note',
  'list_notes',
  'get_links',
  'list_tags',
  'get_recent',
  'expand_terms',
] as const;

export type ReadonlyTool = (typeof READONLY_TOOLS)[number];

/** 写工具清单（MCP-02）。只读模式下可调用但会被拒绝。 */
export const WRITE_TOOLS = [
  'create_note',
  'append_to_note',
  'update_note',
  'add_to_inbox',
] as const;

export type WriteTool = (typeof WRITE_TOOLS)[number];
