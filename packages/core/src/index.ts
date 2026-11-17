/**
 * @zznote/core — 笔记库模型与文件操作（CORE-01）。
 * 纯 Node 实现：MCP 进程、索引 worker 与评测脚本可直接复用，不依赖 Electron。
 */
export const PACKAGE_NAME = '@zznote/core' as const;

export * from './types';
export * from './paths';
export * from './file-version';
export * from './atomic-write';
export * from './frontmatter';
export * from './links';
export * from './references';
export * from './watcher';
export * from './vault';
export * from './templates';
export * from './history-policy';
export * from './history';
export * from './registry';
export * from './ooxml-zip';
export * from './ooxml';
