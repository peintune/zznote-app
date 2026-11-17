/**
 * Tiptap 实例与 ED-01 保真管线的桥接（ED-02）。
 *
 * ED-01 交付了 `EditorSession`（原文切片 + 块身份追踪），但它只认 Tiptap JSON；
 * 这里负责把真实 `Editor` 的变更喂给 session，并在保存时取回保真 Markdown。
 *
 * ## 为什么不用 `editor.getMarkdown()` 或按块序列化整篇
 *
 * ADR 0006 已证明：任何「从 JSON 全量重渲染」的路径都会让格式漂移。
 * 本桥接的做法是：
 * 1. 初始化时用 `EditorSession` 的 `getDoc()` 作为 Tiptap 的初始内容；
 * 2. 每次 `update` 事件把**当前整篇 JSON** 交给 `session.replaceDoc()`；
 * 3. 保存时调 `session.save()` —— 未编辑块仍是原文切片。
 *
 * `replaceDoc` 用 LCS 对齐，所以「只改了一段」时只有那一段会走 serializer。
 */

import type { Editor } from '@tiptap/core';
import { EditorSession, type TiptapDoc, type TiptapNode } from '@zznote/editor';
import { ref, shallowRef, type Ref, type ShallowRef } from 'vue';

export interface EditorBridgeOptions {
  /** 内容由外部（磁盘）变化时用来强制重载，避免把远程改动当成本地编辑。 */
  onDirtyChange?: (dirty: boolean) => void;
}

export interface EditorBridge {
  /** 保真会话；未加载时为 null。 */
  session: ShallowRef<EditorSession | null>;
  /** 是否有未保存改动。 */
  dirty: Ref<boolean>;
  /** 用磁盘内容重建会话（打开笔记、外部改动后）。 */
  load: (markdown: string) => void;
  /** 把 Tiptap 当前内容同步进会话。 */
  syncFromEditor: (editor: Editor) => void;
  /** 取保存用的 Markdown；未加载时返回 null。 */
  toMarkdown: () => string | null;
  /** 保存成功后重建基线。 */
  markSaved: (markdown: string) => void;
  /** 卸载时清空。 */
  reset: () => void;
}

export function useEditorBridge(options: EditorBridgeOptions = {}): EditorBridge {
  const session = shallowRef<EditorSession | null>(null);
  const dirty = ref(false);

  function setDirty(next: boolean): void {
    if (dirty.value === next) return;
    dirty.value = next;
    options.onDirtyChange?.(next);
  }

  function load(markdown: string): void {
    session.value = new EditorSession(markdown, {
      onChange: (state) => setDirty(state.dirty),
    });
    setDirty(false);
  }

  function syncFromEditor(editor: Editor): void {
    const current = session.value;
    if (!current) return;
    const json = editor.getJSON() as unknown as TiptapDoc;
    current.replaceDoc({ type: 'doc', content: json.content as TiptapNode[] });
  }

  function toMarkdown(): string | null {
    return session.value?.save() ?? null;
  }

  function markSaved(markdown: string): void {
    session.value?.markSaved(markdown);
    setDirty(false);
  }

  function reset(): void {
    session.value = null;
    setDirty(false);
  }

  return { session, dirty, load, syncFromEditor, toMarkdown, markSaved, reset };
}
