/** `mcp.*` 的 IPC 处理器（MCP-05）。只做转发，规则在 `mcp-service` 与 `mcp-config`。 */

import type { IpcInput } from '@zznote/shared';

import { handleIpc } from './ipc';
import { buildMcpConfig, mcpState, saveMcpSettings } from './mcp-service';

export const mcpHandlers = {
  'mcp.getSettings': (raw: unknown) => handleIpc('mcp.getSettings', raw, () => mcpState()),
  'mcp.saveSettings': (raw: unknown) =>
    handleIpc('mcp.saveSettings', raw, (input: IpcInput<'mcp.saveSettings'>) =>
      saveMcpSettings(input),
    ),
  'mcp.buildConfig': (raw: unknown) =>
    handleIpc('mcp.buildConfig', raw, (input: IpcInput<'mcp.buildConfig'>) =>
      buildMcpConfig(input),
    ),
};
