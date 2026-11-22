/**
 * MCP Server 的 stdio 入口（MCP-01）。
 *
 * 启动方式按 ADR 0010（SPK-6 实测结论）：
 *
 * ```
 * ELECTRON_RUN_AS_NODE=1 "<App 二进制>" <resources/mcp/zznote-mcp.js> --vault <笔记库路径>
 * ```
 *
 * 三个必须记住的约束：
 * 1. **不能 `require('electron')`**：这个模式下会抛 `Cannot find module 'electron'`。
 *    所有配置只能从 argv / 环境变量来，不能依赖 `app.getPath()`。
 * 2. **stdout 是协议通道**：任何 `console.log` 都会污染 JSON-RPC 帧、让客户端解析失败。
 *    所以日志一律走 stderr（`console.error`）。
 * 3. **不能有交互**：没有窗口、没有 dialog。读不到笔记库就直接报错退出。
 */

import { existsSync } from 'node:fs';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Vault } from '@zznote/core';
import { VaultIndexer } from '@zznote/index';
import { createMcpServer, type McpScope } from '@zznote/mcp';

/** 从 argv 取 `--vault <path>`。 */
export function parseVaultArg(argv: readonly string[]): string | null {
  const index = argv.indexOf('--vault');
  if (index < 0) return null;
  const value = argv[index + 1];
  return value !== undefined && !value.startsWith('--') ? value : null;
}

/**
 * 从环境变量取范围与权限配置。
 *
 * 用环境变量而不是配置文件：MCP 进程读 `.zznote/config.json` 也能做到，
 * 但那等于让外部 Agent 通过改配置扩大自己的权限。环境变量由用户在客户端配置里写，
 * 权限边界更清楚。这些变量由设置页「外部 AI」生成的配置写入（MCP-05）。
 *
 * - `ZZNOTE_MCP_INCLUDE`：逗号分隔的允许目录（空 = 全库）
 * - `ZZNOTE_MCP_EXCLUDE`：逗号分隔的排除目录
 * - `ZZNOTE_MCP_MODE`：`readwrite` 才开写工具；**其它任何值（含没写、拼错）都是只读**
 * - `ZZNOTE_MCP_PRO`：`1` / `0` 是生成配置时 App 判定的授权快照；没写则「未知」
 *
 * 只读是默认，也是任何不认识的值的结果：多给权限的方向出错比少给危险得多。
 */
export function scopeFromEnv(env: Record<string, string | undefined>): McpScope {
  const split = (value: string | undefined): string[] =>
    (value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== '');

  const pro = env.ZZNOTE_MCP_PRO;
  return {
    include: split(env.ZZNOTE_MCP_INCLUDE),
    exclude: split(env.ZZNOTE_MCP_EXCLUDE),
    readonly: env.ZZNOTE_MCP_MODE !== 'readwrite',
    // 只有明确写了 1 / 0 才设置；`undefined` 表示未知，写工具对未知放行（见 `tools-write.ts`）。
    ...(pro === '1' ? { pro: true } : pro === '0' ? { pro: false } : {}),
  };
}

/** 启动 stdio server。 */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const vaultRoot = parseVaultArg(argv);
  if (!vaultRoot) {
    console.error('用法：zznote-mcp --vault <笔记库路径>');
    process.exitCode = 1;
    return;
  }
  if (!existsSync(vaultRoot)) {
    // 不把路径打进日志（隐私规则 13）：只说「路径不存在」。
    console.error('笔记库路径不存在');
    process.exitCode = 1;
    return;
  }

  const vault = new Vault(vaultRoot);
  const indexer = new VaultIndexer({ vaultRoot });
  // 打开索引（不存在会建），但不做全量重建：MCP 是只读旁路，
  // 索引由 App 维护；这里只保证「有库可查」。
  await indexer.open();

  // 直接用解析结果。之前这里在「没配范围」时换成 DEFAULT_SCOPE（永远只读），
  // 会把 `ZZNOTE_MCP_MODE=readwrite` 悄悄吞掉：写工具在发布版里无法启用。
  const server = createMcpServer({ vault, indexer, scope: scopeFromEnv(process.env) });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // 退出时关索引库，避免留下 WAL 锁。
  const shutdown = (): void => {
    try {
      indexer.close();
    } catch {
      // 关不掉也不该阻塞退出。
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/**
 * 直接执行时启动；被 import 时不启动（供测试用）。
 *
 * 判定条件是「入口文件名匹配」而不是「有没有 argv」——打包产物是
 * `zznote-mcp.cjs`（CJS，因为根 package.json 是 `type: module`，用 `.js` 会被
 * 当 ESM 跑而报 `module is not defined`）。这里必须同时认 `.cjs` 与 `.js`：
 * 开发时 `node dist/mcp/zznote-mcp.cjs`，将来若改回 ESM 产物也不用再改这一行。
 */
const entry = process.argv[1] ?? '';
if (/zznote-mcp\.(cjs|js)$/.test(entry) || entry.endsWith('mcp/main.ts')) {
  void main();
}
