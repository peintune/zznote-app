/**
 * @zznote/mcp — MCP 工具定义与实现（MCP-01 只读）。
 *
 * 分三层：
 * - `tools.ts`：纯业务（范围白名单、路径守卫、检索与读取），不依赖 MCP SDK，可直接单测；
 * - `server.ts`：把 tools 注册成 MCP 工具（zod schema + 错误包装）；
 * - 入口在 `apps/desktop/src/mcp/main.ts`（stdio 传输，ADR 0010 的启动方式）。
 */

export { createMcpServer, READONLY_TOOLS, WRITE_TOOLS } from './server';
export type { ReadonlyTool, WriteTool } from './server';

export {
  DEFAULT_SCOPE,
  MAX_RESULT_CHARS,
  McpToolError,
  inScope,
  readNote,
  safeResolve,
  searchNotes,
  truncate,
} from './tools';
export type { McpScope, NoteHit, ToolContext } from './tools';

export { isPrivateContent, isPrivatePath } from './privacy';
export { expandTerms, getLinks, getRecent, listNotes, listTags } from './tools-read';
export { addToInbox, appendToNote, createNote, updateNote } from './tools-write';
export type { WriteResult } from './tools-write';
export type { LinksResult, NoteEntry } from './tools-read';

/** 包名常量（`tests/workspace.test.ts` 用它验证 workspace 链接）。 */
export const PACKAGE_NAME = '@zznote/mcp' as const;
