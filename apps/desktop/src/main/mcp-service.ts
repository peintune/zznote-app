/**
 * 外部 AI（MCP）设置的主进程服务（MCP-05）：保存设置、定位启动脚本、生成配置。
 *
 * 设置存在 `userData/mcp-settings.json`，**不放进笔记库**：笔记库里的文件外部 Agent 能写，
 * 权限来源如果在里面，Agent 就能给自己改权限（ADR 0032 同一个理由）。
 * 而且真正生效的权限并不从这个文件来，而是来自用户复制进客户端的配置里的环境变量，
 * 这个文件只是记住「用户上次想要什么」。
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { app } from 'electron';
import {
  McpSettingsSchema,
  ZZ_ERROR_CODES,
  ZzError,
  type IpcInput,
  type IpcOutput,
  type McpSettings,
} from '@zznote/shared';

import { currentTier } from './account-state';
import { buildConfig, normalizeFolders, packagedScriptPath, validateFolders } from './mcp-config';
import { activeVaultRoot } from './vault-service';

const DEFAULTS: McpSettings = { allowWrite: false, exclude: [] };

const settingsFile = (): string => path.join(app.getPath('userData'), 'mcp-settings.json');

/** 读设置：读不到、格式不对都回到默认（只读、不排除任何目录）。 */
export function readMcpSettings(file = settingsFile()): McpSettings {
  try {
    const parsed = McpSettingsSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeMcpSettings(settings: McpSettings, file = settingsFile()): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(settings), { mode: 0o600 });
  renameSync(tmp, file);
}

/**
 * 启动脚本的位置。
 *
 * 打包后在 `resources/mcp/`（asar 之外，`ELECTRON_RUN_AS_NODE` 才执行得了，ADR 0010）。
 * 开发模式下构建产物在 `dist/mcp/`，`app.isPackaged` 为 false 时回退到它，
 * 这样 `pnpm dev` 下也能看到真实路径。找不到就返回 null，由界面如实说明。
 */
export function resolveScript(): string | null {
  const candidates = app.isPackaged
    ? [packagedScriptPath(process.resourcesPath)]
    : [path.resolve(__dirname, '..', 'mcp', 'zznote-mcp.cjs')];
  return candidates.find((file) => existsSync(file)) ?? null;
}

export function mcpState(): IpcOutput<'mcp.getSettings'> {
  return {
    settings: readMcpSettings(),
    pro: currentTier() === 'pro',
    scriptAvailable: resolveScript() !== null,
    hasVault: activeVaultRoot() !== undefined,
  };
}

export function saveMcpSettings(input: IpcInput<'mcp.saveSettings'>): McpSettings {
  const bad = validateFolders(input.exclude);
  if (bad !== null) {
    // 路径是用户自己输入的，回显它帮助定位；不进日志。
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, `目录不合法：${bad}`);
  }
  const clean: McpSettings = {
    allowWrite: input.allowWrite,
    exclude: normalizeFolders(input.exclude),
  };
  writeMcpSettings(clean);
  return clean;
}

export function buildMcpConfig(input: IpcInput<'mcp.buildConfig'>): IpcOutput<'mcp.buildConfig'> {
  const vault = activeVaultRoot();
  if (!vault) throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  const script = resolveScript();
  if (!script) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '找不到 MCP 启动脚本，请使用安装版');
  }
  const built = buildConfig(
    input.client,
    { command: process.execPath, script, vault },
    readMcpSettings(),
    currentTier() === 'pro',
  );
  return { client: input.client, ...built };
}
