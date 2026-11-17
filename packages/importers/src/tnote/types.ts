/**
 * 旧版 `.tnote` 的类型定义（IMP-03）。
 *
 * `.tnote` 是旧版（`kepler_web` + `tailingai_desktop-test`）把 `editor.getJSON()`
 * 直接 `JSON.stringify` 写盘的结果（旧 `main.js:336` 的 `updateFile`），
 * 所以它就是一份 **ProseMirror / Tiptap 文档 JSON**，没有版本号、没有包装。
 *
 * 这里不复用 `@zznote/editor` 的 `TiptapNode`：那套类型的节点名是**新编辑器**的
 * （`details`/`table`/扩展后的 `image`），而旧版用的是 Tiptap 2 + 六个 Pro 扩展，
 * 节点名与属性都不同（`application-file`、`draggableItem`、`blockMath`…）。
 * 共用类型会让「这里到底按谁的 schema 判断」变模糊，而迁移恰恰是两套 schema 的对接。
 */

/** ProseMirror mark。 */
export interface TnoteMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/** ProseMirror 节点。 */
export interface TnoteNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TnoteNode[];
  marks?: TnoteMark[];
  text?: string;
}

/** 一份完整文档。 */
export interface TnoteDoc {
  type: 'doc';
  content: TnoteNode[];
}

/** 解析结果。 */
export interface TnoteParseResult {
  doc: TnoteDoc;
  /** 非致命问题：未知节点、被展平的折叠块等。 */
  warnings: string[];
}

/**
 * 文档里的一处图片引用。
 *
 * `index` 是**全文遍历顺序**（与转换器使用同一个遍历器），
 * 导入计划用它拼出稳定的附件标识，执行阶段再用同一个下标取回。
 */
export interface TnoteAssetRef {
  index: number;
  /** 原始 `src`（可能是 `data:`、`file://`、`https://` 或相对路径）。 */
  src: string;
  /** 图片替代文本，可为空。 */
  alt: string;
}

/** 一个已解析出的附件（字节 + 建议扩展名）。 */
export interface ResolvedAsset {
  bytes: Uint8Array;
  /** 带点扩展名，如 `.png`。 */
  ext: string;
}
