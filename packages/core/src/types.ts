/** packages/core 的公共类型。纯 Node，不引用 Electron 或 DOM。 */

/** 编辑器打开文件时记下的磁盘版本，用于保存前的外部修改冲突检测。 */
export interface FileVersion {
  hash: string;
  mtimeMs: number;
  size: number;
}

export interface ResolvedPath {
  absolute: string;
  /** 相对笔记库根目录，统一用 / 分隔 */
  relative: string;
  /** realpath 之后的笔记库根目录，用于符号链接逃逸判断 */
  rootReal: string;
  exists: boolean;
}

/** 删除到系统回收站的实现由宿主注入（Electron 用 shell.trashItem）。 */
export type TrashFn = (absolutePath: string) => Promise<void>;

export interface VaultDescriptor {
  id: string;
  name: string;
  root: string;
}

export interface VaultState extends VaultDescriptor {
  active: boolean;
}

export type VaultChangeType = 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir';

export interface VaultChange {
  type: VaultChangeType;
  /** 相对路径，统一用 / 分隔 */
  relative: string;
}

export interface ParsedLink {
  raw: string;
  target: string;
  heading: string | null;
  display: string | null;
  embed: boolean;
  start: number;
  end: number;
}

export interface ParsedTag {
  raw: string;
  tag: string;
  start: number;
  end: number;
  source: 'body' | 'frontmatter';
}

export interface EntryInfo {
  path: string;
  kind: 'file' | 'directory';
  size: number;
  mtimeMs: number;
}

export interface FrontmatterFields {
  id?: string;
  title?: string;
  tags?: string[];
  aliases?: string[];
  created?: string;
  updated?: string;
  source?: string;
  summary?: string;
}

export interface ParsedFrontmatter {
  present: boolean;
  yamlText: string;
  body: string;
  newline: '\n' | '\r\n';
  data: Record<string, unknown>;
  known: FrontmatterFields;
}

export interface VaultOptions {
  /** 未提供时 deleteToTrash 抛 ZZ_TRASH_UNAVAILABLE，绝不静默永久删除。 */
  trashFn?: TrashFn;
}
