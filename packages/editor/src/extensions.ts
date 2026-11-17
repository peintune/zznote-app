/**
 * 编辑器扩展组合（ED-04 扩展，ADR 0007 + ADR 0018）。
 *
 * 原则不变：
 * - 只用 Tiptap 3.34.0 官方 MIT 包，**不引入任何 `@tiptap-pro/*`**；
 * - 版本整组同版本（peer 要求精确一致）；
 * - 这里只装配扩展，不碰 DOM；渲染层样式在 `tiptap.css`。
 *
 * 相比 ED-01 新增：详情块（折叠）、数学公式（KaTeX）、目录、文件拖放、拖拽手柄、emoji。
 * ED-07 补齐：表格、任务列表、脚注、图片拖拽缩放（原先映射层产出了这些节点，
 * 但 schema 里没有对应扩展，Tiptap 会整篇放弃内容）。
 */

import type { Extensions } from '@tiptap/core';
// 单包导出三个独立 Node；**必须用具名导入**——default 只有 Details，
// 写成三行 default import 会拿到同一个对象，触发 "Duplicate extension names: ['details']"。
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { DragHandle } from '@tiptap/extension-drag-handle';
import Emoji from '@tiptap/extension-emoji';
import FileHandler from '@tiptap/extension-file-handler';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Mathematics from '@tiptap/extension-mathematics';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { TableOfContents } from '@tiptap/extension-table-of-contents';
import StarterKit from '@tiptap/starter-kit';

import { COMMON_EMOJIS } from './emoji-data';
import { FootnoteDef, FootnoteRef } from './footnote';

/** 编辑器扩展配置项。 */
export interface EditorExtensionsOptions {
  /** 是否启用代码块。 */
  codeBlock?: boolean;
  /**
   * 拖拽手柄的挂载元素工厂。
   *
   * 必须由渲染层注入：本包在 Node 侧也要能 import（评测脚本、MCP 复用），
   * 不能直接引用 `document`。
   */
  dragHandleRender?: () => unknown;
  /** 目录变化的回调；渲染层用它刷新大纲。 */
  onTocUpdate?: (items: unknown[]) => void;
  /**
   * Markdown 里的图片相对路径 → 浏览器可加载的 URL（UI-04）。
   *
   * 必须由渲染层注入，理由同 `dragHandleRender`：`zznote-file://` 是桌面端的
   * 自定义协议，editor 包要能在纯 Node（评测/MCP）里跑。
   *
   * **只影响渲染**，不改节点属性——Markdown 里必须始终存相对路径，
   * 否则换机或用 Obsidian 打开时图片全断。
   */
  resolveImageSrc?: (src: string) => string;
  /**
   * 代码块语法高亮（UI-04）。
   *
   * 由渲染层注入一个 lowlight 实例：`lowlight` 依赖 highlight.js 的语法表，
   * 打进来约 200KB，而 editor 包要能在纯 Node（评测/MCP）里跑、不该硬背这个开销。
   * 不注入时退回原生 `<pre><code>`（无高亮），功能不受影响。
   */
  codeBlockLowlight?: unknown;
  /**
   * 点击公式时的回调（ED-07）。
   *
   * 编辑公式要弹面板，属于渲染层；本包只负责把「点了哪个、位置、当前内容」交出去。
   * 不注入时公式不可点（只读展示）。
   */
  onMathClick?: (info: MathClickInfo) => void;
}

/** 点击公式时交给渲染层的信息。 */
export interface MathClickInfo {
  kind: 'inline' | 'block';
  latex: string;
  /** 公式节点在文档里的位置，`updateInlineMath` / `updateBlockMath` 要用。 */
  pos: number;
}

/**
 * 构建扩展清单。
 *
 * 注意 `@tiptap/extension-details` 是单包导出 `Details` / `DetailsContent` / `DetailsSummary`
 * 三个具名导出（ADR 0007 第 2 点：**不要**另装 `-content`/`-summary`，公共 npm 只有 2.26.2）。
 */
export function createEditorExtensions(options: EditorExtensionsOptions = {}): Extensions {
  const {
    codeBlock = true,
    dragHandleRender,
    onTocUpdate,
    resolveImageSrc,
    codeBlockLowlight,
    onMathClick,
  } = options;

  /*
  代码块：注入了 lowlight 就用带高亮的版本，否则退回 StarterKit 自带的无高亮版本。

  注意两者**不能同时**注册——都叫 `codeBlock`，Tiptap 会报
  "Duplicate extension names: ['codeBlock']"。所以 StarterKit 里要关掉它。
  */
  const highlighted = codeBlockLowlight !== undefined;

  const extensions: Extensions = [
    StarterKit.configure({
      // 高亮版自己注册 codeBlock，这里必须关掉避免重名。
      codeBlock: codeBlock && !highlighted ? {} : false,
      // 标题只开放到 4 级：笔记场景 5/6 级实际不用（手册 04）。
      heading: { levels: [1, 2, 3, 4] },
      link: { openOnClick: false, autolink: false },
    }),

    /*
    折叠块（ED-07）：在 Markdown 里存成 Obsidian 的可折叠提示块 `> [!note]- 标题`（手册 03）。

    `open` 是展开/收起状态，**纯视图状态**，序列化时不看它，所以点开看一眼不会把笔记标成未保存。
    `calloutType`（note/tip/warning…）和 `fold`（`-` 默认收起、`+` 默认展开）是文件里写的内容，
    必须往返不丢，但**不能放在 `details` 节点上**：扩展的展开按钮用
    `setNodeMarkup(pos, undefined, { open })` 切换，这会把节点上没列出的属性重置成默认值，
    点一下展开就把 `[!warning]+` 改成了 `[!note]-`。放在 `detailsSummary` 上，按钮碰不到它。
    */
    Details.configure({ persist: true }),
    DetailsSummary.extend({
      addAttributes() {
        return {
          calloutType: { default: 'note', rendered: false },
          fold: { default: '-', rendered: false },
        };
      },
    }),
    DetailsContent,

    // 数学公式：行内 `$...$` 与块级 `$$...$$`，由 KaTeX 渲染。
    // 显式锁 katex ^0.18.0——latest 0.19.x 超出 peer 范围（ADR 0007）。
    Mathematics.configure({
      katexOptions: {
        throwOnError: false,
        // 公式里的中文等非数学字符不应报错，直接按文本渲染。
        strict: false,
      },
      inlineOptions: onMathClick
        ? {
            onClick: (node, pos) =>
              onMathClick({ kind: 'inline', latex: String(node.attrs.latex ?? ''), pos }),
          }
        : undefined,
      blockOptions: onMathClick
        ? {
            onClick: (node, pos) =>
              onMathClick({ kind: 'block', latex: String(node.attrs.latex ?? ''), pos }),
          }
        : undefined,
    }),

    // 目录：不在这里渲染，只维护结构，渲染层通过 onUpdate 拿数据。
    TableOfContents.configure({
      anchorTypes: ['heading'],
      onUpdate: (items) => onTocUpdate?.(items as unknown[]),
    }),

    /*
    图片（ED-03 / ED-07）。

    - 行内节点（`inline: true`）：Markdown 里图片本来就在段落里，`![a](b) 文字 ![c](d)` 合法；
      原先设成块级，映射层产出的 `paragraph > image` 违反 schema，编辑中状态不一致。
    - 拖拽缩放用官方 `resize` 选项：四角手柄、锁定宽高比，松手后把宽度写进 `width` 属性，
      保存成 `![alt|宽度](路径)`（手册 03/04）。
    - `src` 的路径换算放在**属性的 renderHTML** 而不是节点的 renderHTML：缩放用的 NodeView
      读的是属性渲染结果，不走节点 renderHTML，写在后者会让带缩放的图片又变回 404。
      只改 DOM、不改节点属性，所以保存回去仍是 `附件/a.png`（UI-04）。
    - `height` 不渲染也不存：Markdown 只记宽度，高度永远按比例算。
    */
    Image.extend({
      addAttributes() {
        const resolve = resolveImageSrc ?? ((value: string) => value);
        return {
          ...this.parent?.(),
          src: {
            default: null,
            renderHTML: (attributes) => ({ src: resolve(String(attributes.src ?? '')) }),
          },
          // 存成数字像素；`null` 表示按原始宽度自适应。
          width: {
            default: null,
            parseHTML: (element) => {
              const value = element.getAttribute('data-width');
              return value ? Number(value) : null;
            },
            renderHTML: (attributes) =>
              attributes.width ? { 'data-width': String(attributes.width) } : {},
          },
          height: { default: null, rendered: false },
        };
      },
    }).configure({
      inline: true,
      allowBase64: false,
      resize: {
        enabled: true,
        directions: ['bottom-right', 'bottom-left', 'top-right', 'top-left'],
        minWidth: 48,
        minHeight: 24,
        alwaysPreserveAspectRatio: true,
      },
    }),

    /*
    表格：GFM 表格的所见即所得。Tab 跳格、最后一格按 Tab 自动加行。

    单元格内容限制成**单个段落**（官方默认是 `block+`）：GFM 的一个单元格只能放一行行内内容，
    放不下任务列表、折叠块、公式块。默认规则允许在格子里插这些，保存时它们会被悄悄丢掉
    （ED-07 的 E2E 里实测过：在格子里用斜杠菜单插任务列表，保存后只剩空单元格）。
    schema 层直接禁止，斜杠命令在格子里就不会生效，而不是「看着成功、存盘消失」。
    */
    Table,
    TableRow,
    TableHeader.extend({ content: 'paragraph' }),
    TableCell.extend({ content: 'paragraph' }),

    // 任务列表：`- [ ]` / `- [x]`，允许嵌套。
    TaskList,
    TaskItem.configure({ nested: true }),

    // 脚注：`[^1]` 与 `[^1]: 内容`（自写节点，见 footnote.ts）。
    FootnoteRef,
    FootnoteDef,

    // 文件拖放：图片由渲染层接管（写到附件目录并插入相对路径）。
    // 这里只放行类型，具体处理在 TiptapEditor 的 editorProps.handleDrop。
    FileHandler.configure({
      allowedMimeTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
      onDrop: () => {
        // 由 TiptapEditor 的 handleDrop 统一处理，避免两套落盘逻辑。
      },
      onPaste: () => {
        // 同上。
      },
    }),

    // emoji：只注册常用的一组，**不用 `gitHubEmojis`**。
    //
    // `gitHubEmojis` 会 import 整个 `emojibase-data`（49MB 源，打包后约 700KB），
    // 而 emoji 在笔记场景是锦上添花——不值得为它让主包翻倍。
    // 需要完整短码表时改成懒加载（ED-04 的遗留项）。
    Emoji.configure({
      emojis: COMMON_EMOJIS,
      enableEmoticons: true,
    }),
  ];

  if (dragHandleRender) {
    // 拖拽手柄需要渲染层提供的挂载点；不注入就不注册，避免 Node 侧 import 时触碰 DOM。
    // DragHandle 的 render 要求返回 Element；这里用 unknown 承接，
    // 由渲染层保证类型（本包不引 DOM lib，见文件头注释）。
    // render 的返回类型由 DragHandle 内部声明（依赖 DOM lib），本包不引 DOM，
    // 因此用 never 断言把类型检查交给调用方。
    extensions.push(DragHandle.configure({ render: dragHandleRender as never }));
  }

  if (highlighted) {
    // 带语法高亮的代码块，替换 StarterKit 的同名节点（上面已关掉）。
    extensions.push(
      CodeBlockLowlight.configure({
        lowlight: codeBlockLowlight as never,
        // 默认语言给空：没写 ```` ```js ```` 时不强行按 JS 高亮，
        // 否则纯文本代码块会被染成奇怪的颜色。
        defaultLanguage: null,
      }),
    );
  }

  return extensions;
}

/** 编辑器支持的顶层块类型，供命令菜单与「插入块」使用。 */
export const SUPPORTED_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'codeBlock',
  'horizontalRule',
  'details',
  'table',
  'taskList',
  'blockMath',
  'footnoteDef',
] as const;

export type SupportedBlockType = (typeof SUPPORTED_BLOCK_TYPES)[number];
