/**
 * 单节点转换入口。
 *
 * `mapping.ts` 面向整篇文档；编辑会话需要「一个 Tiptap 节点 → 一段 mdast」的细粒度入口，
 * 单独放一个文件避免 `session.ts` 反向依赖内部函数（那些函数没有导出）。
 */

import type { RootContent } from 'mdast';

import type { TiptapNode } from './mapping-types';
import { tiptapToMdast } from './mapping-reverse';

/** 一个 Tiptap 节点转成 mdast 节点数组。 */
export function nodeFromTiptap(node: TiptapNode): RootContent[] {
  return tiptapToMdast(node);
}
