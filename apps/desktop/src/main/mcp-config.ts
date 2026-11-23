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

import type { McpSettings } from '@zznote/shared';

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

/**
 * 值里有空格、逗号、引号或中文标点时加双引号（内部的双引号转义为 `\"`）。
 * 只有需要的才加，常见的 `readwrite`、`1` 保持原样，句子读起来不啰嗦。
 */
export function quoteIfNeeded(value: string): string {
  if (value !== '' && !/[\s,，。"'“”]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

/**
 * 生成一句话指令（UI-11）：用户复制后交给任何 Agent，由 Agent 自己把 zznote 加进它的 MCP 配置。
 *
 * 一句话里必须包含 Agent 完成配置所需的全部信息：服务名、启动命令、脚本、笔记库、
 * 环境变量（权限与排除目录）。少一样，Agent 就得回头问用户，那就失去了「一句话」的意义。
 *
 * 权限语义与以前完全一致：环境变量由 `buildEnv` 决定，非 Pro 勾读写仍是只读。
 */
export function buildConfig(launch: McpLaunch, settings: McpSettings, pro: boolean): BuiltConfig {
  const env = buildEnv(settings, pro);
  const effective = env.ZZNOTE_MCP_MODE === 'readwrite' ? 'readwrite' : 'read';
  const args = [launch.script, '--vault', launch.vault];

  // 环境变量里 `ELECTRON_RUN_AS_NODE` 是实现细节，Agent 必须带上，但不需要给用户看。
  // 值里含空格、逗号、引号时要加双引号：否则 Agent 按空格切分会把 `a b` 拆成两个目录，
  // 排除规则就少了一条，这是隐私问题，不是格式问题。
  const envPairs = Object.entries(env)
    .map(([key, value]) => `${key}=${quoteIfNeeded(value)}`)
    .join('，');

  const text = [
    `请把名为「${SERVER_NAME}」的 MCP 服务器加入你的配置（stdio 方式），然后重新加载 MCP 服务。`,
    `启动命令是 ${launch.command}，参数依次是：${args.join(' ')}。`,
    `启动时的环境变量：${envPairs}。`,
    '如果你的配置已有其它服务，只新增这一项，不要替换整个配置。',
  ].join('');

  const notes: string[] = [];
  if (settings.allowWrite && !pro) {
    notes.push('你勾选了允许写入，但读写需要 Pro，这份指令仍是只读。');
  }
  if (effective === 'readwrite') {
    notes.push('读写模式：外部 Agent 可以新建、追加、修改笔记。每次修改前会先存一份历史版本。');
  }
  return { text, effective, note: notes.join('\n') };
}

/** 打包后 `zznote-mcp.cjs` 的位置（`extraResources` 放在 asar 之外）。 */
export function packagedScriptPath(resourcesPath: string): string {
  return path.join(resourcesPath, 'mcp', 'zznote-mcp.cjs');
}
