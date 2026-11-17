<!--
  Tiptap 编辑器视图（ED-02）。

  只负责「渲染编辑器 + 把变更抛出去」，保存与磁盘交互留在 NoteEditor。
  扩展清单来自 ED-01 的 `createEditorExtensions`（全 MIT、无 Pro）。
-->
<script setup lang="ts">
import { createEditorExtensions, type EditorCommand, type TiptapDoc } from '@zznote/editor';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { onBeforeUnmount, ref, watch } from 'vue';

import { saveClipboardImage, trySaveImage } from '../lib/attachments';
import { assetSrc, assetUrl } from '../lib/assets';
import { lowlight } from '../lib/highlight';
import { loadCandidates } from '../composables/link-candidates';
import { handleFootnoteClick } from '../composables/useFootnoteClick';
import { useMathPanel } from '../composables/useMathPanel';
import { useTableToolbar } from '../composables/useTableToolbar';
import { useWikiLink } from '../composables/useWikiLink';
import ImageLightbox from './ImageLightbox.vue';
import LinkMenu from './LinkMenu.vue';
import MathEditor from './MathEditor.vue';
import SlashMenu from './SlashMenu.vue';
import TableToolbar from './TableToolbar.vue';

// KaTeX 样式：Mathematics 扩展只输出 HTML 结构，样式要自己引。
import 'katex/dist/katex.min.css';
// 编辑器节点的排版样式（见 styles/editor.css 顶部说明）。
import '../styles/editor.css';
import '../styles/editor-elements.css';
// 语法高亮配色（UI-04，hljs 类名 → token 变量）。
import '../styles/code-highlight.css';

/** 斜杠菜单状态。`null` 表示未打开。 */
const slash = ref<{ x: number; y: number; query: string } | null>(null);

/** 最近一次缩放结束的时间戳；松手后紧跟着的那次 click 要忽略。 */
let lastResizeEnd = 0;

/** 灯箱：点击图片时打开，`null` 表示关闭。 */
const lightbox = ref<{ src: string; alt: string } | null>(null);

const props = defineProps<{
  /** 初始文档（Tiptap JSON）。 */
  doc: TiptapDoc | null;
  /** 只读模式（比如查看外部文件）。 */
  readonly?: boolean;
}>();

const emit = defineEmits<{
  ready: [editor: ReturnType<typeof useEditor>];
  update: [];
}>();

/** 公式面板（ED-07）。`editor` 在下面才创建，所以这里传取值函数。 */
const math = useMathPanel(() => editor.value as never);
/** 表格工具条（ED-07）：光标在表格里时显示增删行列。 */
const tableBar = useTableToolbar(() => editor.value as never);

const editor = useEditor({
  content: props.doc ?? { type: 'doc', content: [{ type: 'paragraph' }] },
  editable: !props.readonly,
  extensions: createEditorExtensions({
    // 图片相对路径 → zznote-file://vault/...（UI-04）。
    // 只影响渲染，节点属性依旧是相对路径，保存回去不会污染 Markdown。
    resolveImageSrc: assetUrl,
    // 代码块语法高亮（UI-04）。不注入则退回无高亮的 <pre><code>。
    codeBlockLowlight: lowlight,
    // 点击公式弹出编辑面板（ED-07）。位置取被点公式的屏幕坐标，面板贴在它下方。
    onMathClick: (info) => math.open(info),
    // 拖拽手柄的 DOM 由渲染层提供（editor 包不引 DOM lib）。
    dragHandleRender: () => {
      const handle = document.createElement('div');
      handle.className = 'zz-drag-handle';
      handle.innerHTML = '<span></span><span></span><span></span>';
      return handle;
    },
  }),
  editorProps: {
    attributes: {
      class: 'tiptap-content',
      spellcheck: 'false',
    },
    // 粘贴图片：写到附件目录后插入相对路径。
    handlePaste: (_view, event) => {
      const clipboard = event.clipboardData;
      if (!clipboard) return false;
      const hasImage = Array.from(clipboard.items).some(
        (item) => item.kind === 'file' && item.type.startsWith('image/'),
      );
      if (!hasImage) return false;

      void (async () => {
        const saved = await saveClipboardImage(event);
        if (!saved) return;
        insertImage(saved.relPath, '');
      })();
      // 返回 true 阻止默认的 base64 粘贴。
      return true;
    },
    // 拖入图片：同上。
    handleDrop: (view, event, _slice, moved) => {
      if (moved) return false;
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
        file.type.startsWith('image/'),
      );
      if (files.length === 0) return false;

      event.preventDefault();
      void (async () => {
        for (const file of files) {
          const saved = await trySaveImage(file);
          if (!saved) continue;
          insertImage(saved.relPath, file.name);
        }
      })();
      return true;
    },
    // 点击图片打开灯箱。
    handleClick: (_view, _pos, event) => {
      // 脚注引用 / 标签：点上去进入该脚注的正文（见 useFootnoteClick）。
      if (handleFootnoteClick(editor.value as never, event.target)) return true;
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return false;
      // 拖角缩放松手时也会冒出一次 click，不能当成「点图看大图」。
      // 缩放手柄在图片外层容器里，`data-resize-state` 在拖动期间是 "true"，
      // 松手那一刻已改回，所以再看一眼鼠标是不是落在手柄上过。
      if (target.closest('[data-resize-container][data-resize-state="true"]')) return false;
      if (Date.now() - lastResizeEnd < 250) return false;
      // 灯箱也要拿原始相对路径：DOM 上的 src 已经被换成了协议 URL，
      // 直接传会让大图加载走错域（app 域 → 404）。
      lightbox.value = { src: assetSrc(target.getAttribute('src') ?? ''), alt: target.alt };
      return true;
    },
  },
  // 选区移动或内容变化后，重新判断表格工具条要不要显示。
  onSelectionUpdate: () => tableBar.refresh(),
  onUpdate: ({ editor: instance }) => {
    tableBar.refresh();
    maybeOpenSlash(instance);
    // 斜杠菜单优先：两者都靠 `/` 或 `[[` 触发，同时打开会互相抢输入焦点。
    if (!slash.value) wiki.maybeOpen(instance);
    emit('update');
  },
  onCreate: ({ editor: instance }) =>
    emit('ready', instance as unknown as ReturnType<typeof useEditor>),
});

// 外部换文档（切换笔记）时整体替换内容，不进入 undo 栈。
watch(
  () => props.doc,
  (next) => {
    const instance = editor.value;
    if (!instance || !next) return;
    instance.commands.setContent(next, { emitUpdate: false });
  },
);

watch(
  () => props.readonly,
  (value) => {
    editor.value?.setEditable(!value);
  },
);

// 缩放手柄用 document 级 mouseup 收尾（见 Tiptap ResizableNodeView），这里同样在
// 捕获阶段看一眼：mouseup 时若图片容器还处于缩放中，记下时间，供上面的 click 判断。
function onGlobalMouseUp(): void {
  if (!document.querySelector('[data-resize-container][data-resize-state="true"]')) return;
  lastResizeEnd = Date.now();
  // 缩放手柄在 mousedown 时 preventDefault，焦点不会进编辑器；不补这一步，
  // 从文件树点开笔记后直接拖图再按 Cmd+S 没有反应（保存键只监听编辑器内部）。
  // 延后一拍：Tiptap 的提交回调在同一次 mouseup 里稍后才执行。
  setTimeout(() => editor.value?.commands.focus(), 0);
}
window.addEventListener('mouseup', onGlobalMouseUp, true);

onBeforeUnmount(() => {
  window.removeEventListener('mouseup', onGlobalMouseUp, true);
  editor.value?.destroy();
});

/**
 * 插入图片节点。
 *
 * `alt` 用文件名（不含扩展名），便于在源码模式里辨认；
 * `src` 是笔记库内相对路径，渲染时由 `zznote-file://` 协议解析。
 */
function insertImage(relPath: string, alt: string): void {
  const instance = editor.value;
  if (!instance) return;
  const altText = alt.replace(/\.[^.]+$/, '');
  instance.chain().focus().setImage({ src: relPath, alt: altText }).run();
  emit('update');
}

/**
 * 检测「刚输入 `/`」并弹出斜杠菜单。
 *
 * 用文档级的 `textBetween` 判断前一个字符，而不是 `$from.parent`：
 * 段首、列表项、引用里的 `$from.parent` 层级不同，容易判错。
 * 只在段首或空白后触发——`http://`、`1/2` 这类不该弹菜单。
 */
function maybeOpenSlash(instance: {
  state: {
    selection: { from: number; empty: boolean };
    doc: { textBetween: (from: number, to: number, blockSeparator?: string) => string };
  };
  view: { coordsAtPos: (pos: number) => { left: number; bottom: number } };
  isEditable?: boolean;
}): void {
  const { from, empty } = instance.state.selection;
  if (!empty || from < 1) return;

  const typed = instance.state.doc.textBetween(from - 1, from);
  if (typed !== '/') return;

  // 前一个字符必须是「段首」或空白，否则不弹（URL、分数、路径）。
  // 注意 `textBetween` 跨块时会返回 blockSeparator（默认 '\n\n'），
  // 因此取最后一个字符判断，而不是整段比较。
  const prevText = from >= 2 ? instance.state.doc.textBetween(from - 2, from - 1) : '';
  const prev = prevText.slice(-1);
  if (prev && prev !== ' ' && prev !== '\n') return;

  const coords = instance.view.coordsAtPos(from);
  slash.value = { x: coords.left, y: coords.bottom + 4, query: '' };
}

/** 执行选中的斜杠命令，先把已输入的 `/query` 删掉。 */
function runCommand(command: EditorCommand): void {
  const instance = editor.value;
  // 先算出要删掉的长度，再关菜单——关掉后 slash 就是 null 了。
  const queryLength = (slash.value?.query.length ?? 0) + 1;
  slash.value = null;
  if (!instance) return;

  const { from } = instance.state.selection;
  instance
    .chain()
    .focus()
    .deleteRange({ from: Math.max(0, from - queryLength), to: from })
    .run();

  command.run(instance.chain() as never);
}

/**
 * 双链联想（ED-05）。
 *
 * 逻辑全在 `useWikiLink` 里：候选一次拉全库并缓存，之后每次击键只在本地过滤，
 * 满足手册 04 的「`[[` 联想 < 100ms」。
 */
const wiki = useWikiLink(loadCandidates, () => emit('update'));

defineExpose({ editor });
</script>

<template>
  <EditorContent :editor="editor" class="tiptap-host" />

  <SlashMenu
    v-if="slash"
    :x="slash.x"
    :y="slash.y"
    :query="slash.query"
    @select="runCommand"
    @close="slash = null"
  />

  <LinkMenu
    v-if="wiki.state.value"
    :x="wiki.state.value.x"
    :y="wiki.state.value.y"
    :query="wiki.state.value.query"
    :candidates="wiki.state.value.candidates"
    @select="(value) => editor && wiki.insert(editor, value)"
    @close="wiki.close"
  />

  <TableToolbar
    v-if="tableBar.position.value"
    :x="tableBar.position.value.x"
    :y="tableBar.position.value.y"
    @action="tableBar.run"
  />

  <MathEditor
    v-if="math.state.value"
    :x="math.state.value.x"
    :y="math.state.value.y"
    :kind="math.state.value.kind"
    :latex="math.state.value.latex"
    @confirm="math.apply"
    @remove="math.apply(null)"
    @close="math.close"
  />

  <ImageLightbox v-if="lightbox" :src="lightbox.src" :alt="lightbox.alt" @close="lightbox = null" />
</template>
