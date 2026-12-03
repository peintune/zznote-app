/**
 * @zznote/shared — 共享类型、IPC 契约、错误码（M0-02 起提供真实导出）。
 * 新增通道、错误码、设置项、遥测事件都要在对应文件里登记。
 */
export const PACKAGE_NAME = '@zznote/shared' as const;

export * from './ai-contracts';
export * from './agent-contracts';
export * from './note-excerpt';
export * from './model-tool-markup';
export * from './billing-contracts';
export * from './conversation-contracts';
export * from './errors';
export * from './ipc';
export { CAPTURE_SHOWN_CHANNEL } from './notes-contracts';
export {
  ASSISTANT_ACCELERATOR,
  ASSISTANT_NAVIGATION_CHANNEL,
  ASSISTANT_SHORTCUT_CHANGED_CHANNEL,
  AssistantNavigationSchema,
  AssistantShortcutSchema,
  type AssistantNavigation,
} from './assistant-window-contracts';
export * from './mcp-contracts';
export * from './preload-api';

export * from './credits-contracts';
export * from './accelerator';
