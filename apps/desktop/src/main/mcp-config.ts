/**
 * 生成给外部 AI 客户端用的 MCP 配置（MCP-05）。纯函数，不依赖 Electron，可在 Node 单测。
 *
 * ## 谁来判定「能不能写」
 *
 * MCP 进程拿不到授权状态，也没有设置（它不能 `require('electron')`，ADR 0010）。
 * 所以**在生成配置的这一刻**由 App 判定：
 *
 * - 用户勾了读写 **且** 当前是 Pro → 写进 `ZZNOTE_MCP_MODE=readwrite`、`ZZNOTE_MCP_PRO=1`；
 * - 其余一律 `read`，并把 `ZZNOTE_MCP_PRO=0` 写进去（明确告诉 MCP 进程「不是 Pro」）。
 *
 * 这个判定是**生成时的快照**，不是实时的：用户退款后，已经复制出去的配置还写着 `readwrite`。
 * 手册 09 把真正的边界放在设置页（ADR 0044），MCP 进程只在明确知道非 Pro 时拒绝。
 * 这意味着一份旧配置能在授权失效后继续写入，直到用户重新生成配置。这是已知限制，不是遗漏。
 *
 * ## 为什么用环境变量，而不是让 MCP 进程读 `.zznote/config.json`
 *
 * 外部 Agent 能写笔记库里的文件（读写模式下的 `create_note` 就是）。如果权限来自笔记库里的
 * 配置文件，Agent 可以先给自己改一份配置再重启。环境变量由用户在客户端的配置里写，
 * Agent 改不了（ADR 0032 的同一个理由）。
 */

import path from 'node:path';

import type { McpClient, McpSettings } from '@zznote/shared';

export interface McpLaunch {
  /** 启动命令：App 二进制（Electron 当 Node 用，见 ADR 0010）。 */
  command: string;
  /** `zznote-mcp.cjs` 的绝对路径。 */
  script: string;
  /** 笔记库根目录。 */
  vault: string;
}

export interface BuiltConfig {
  text: string;
  effective: 'read' | 'readwrite';
  note: string;
}

const SERVER_NAME = 'zznote';

/** 环境变量：权限与范围。顺序固定，方便人读和测试。 */
export function buildEnv(settings: McpSettings, pro: boolean): Record<string, string> {
  const readwrite = settings.allowWrite && pro;
  const env: Record<string, string> = {
    ELECTRON_RUN_AS_NODE: '1',
    ZZNOTE_MCP_MODE: readwrite ? 'readwrite' : 'read',
    ZZNOTE_MCP_PRO: pro ? '1' : '0',
  };
  const exclude = normalizeFolders(settings.exclude);
  if (exclude.length > 0) env.ZZNOTE_MCP_EXCLUDE = exclude.join(',');
  return env;
}

/**
 * 目录列表规范化：去空白、去掉首尾斜杠、去重（不区分大小写）。
 *
 * 目录名里的逗号会被 `scopeFromEnv` 当成分隔符切开，变成两个无关的目录，
 * 所以含逗号的目录不放进去（调用方在保存设置时就应该拒绝，见 `validateFolders`）。
 */
export function normalizeFolders(folders: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of folders) {
    const folder = raw
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    if (folder === '' || folder.includes(',')) continue;
    const key = folder.normalize('NFC').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(folder);
  }
  return out;
}

/** 保存设置前的校验：返回第一个不合规的目录，全部合规返回 null。 */
export function validateFolders(folders: readonly string[]): string | null {
  for (const raw of folders) {
    const folder = raw.trim();
    if (folder.includes(',')) return folder;
    if (folder.replace(/\\/g, '/').split('/').includes('..')) return folder;
  }
  return null;
}

/** shell 单引号转义：把 `'` 变成 `'\''`。 */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildConfig(
  client: McpClient,
  launch: McpLaunch,
  settings: McpSettings,
  pro: boolean,
): BuiltConfig {
  const env = buildEnv(settings, pro);
  const effective = env.ZZNOTE_MCP_MODE === 'readwrite' ? 'readwrite' : 'read';
  const args = [launch.script, '--vault', launch.vault];

  const notes: string[] = [];
  if (settings.allowWrite && !pro) {
    notes.push('你勾选了允许写入，但读写需要 Pro，这份配置仍是只读。');
  }
  if (effective === 'readwrite') {
    notes.push('读写模式：外部 Agent 可以新建、追加、修改笔记。每次修改前会先存一份历史版本。');
  }

  if (client === 'claude-code') {
    // `claude mcp add <name> -e K=V ... -- <command> <args...>`：`--` 之后都是子进程的命令行。
    const envFlags = Object.entries(env)
      .map(([key, value]) => `-e ${shellQuote(`${key}=${value}`)}`)
      .join(' ');
    const tail = [launch.command, ...args].map(shellQuote).join(' ');
    notes.push('在终端里运行这条命令。默认只对当前目录的项目生效；加 `-s user` 则对所有项目生效。');
    return {
      text: `claude mcp add ${SERVER_NAME} ${envFlags} -- ${tail}`,
      effective,
      note: notes.join('\n'),
    };
  }

  const entry = { command: launch.command, args, env };
  const snippet = JSON.stringify({ mcpServers: { [SERVER_NAME]: entry } }, null, 2);

  if (client === 'claude-desktop') {
    notes.push(
      '把 `mcpServers` 里的 `zznote` 合并进 Claude Desktop 的配置文件（设置 → 开发者 → 编辑配置），然后重启 Claude Desktop。已有其它服务时只加这一项，不要整个替换。',
    );
  } else if (client === 'cursor') {
    notes.push(
      '放进 Cursor 的 `~/.cursor/mcp.json`（或项目里的 `.cursor/mcp.json`），已有内容时只加这一项。',
    );
  } else {
    notes.push('任何支持 stdio 方式 MCP 服务的客户端都可以用这份 JSON。');
  }
  return { text: snippet, effective, note: notes.join('\n') };
}

/** 打包后 `zznote-mcp.cjs` 的位置（`extraResources` 放在 asar 之外）。 */
export function packagedScriptPath(resourcesPath: string): string {
  return path.join(resourcesPath, 'mcp', 'zznote-mcp.cjs');
}
