/**
 * `[[` 双链联想（ED-05）。
 *
 * 从 `TiptapEditor.vue` 抽出来，两个原因：
 * 1. Vue 组件有 300 行上限，而联想逻辑（检测、候选缓存、插入、光标落点）自成一块；
 * 2. 这些逻辑只依赖 ProseMirror 的**结构化接口**（selection / doc.textBetween /
 *    view.coordsAtPos），不需要真实 DOM，抽出来才能解释清楚「为什么不看 DOM」。
 *
 * 性能约定（手册 04 要求 `[[` 联想 < 100ms）：候选**一次拉全库**并缓存，
 * 之后每次击键只在本地过滤（`@zznote/editor` 的 `suggest` 纯函数），
 * 不再走 IPC。
 */

import type { SuggestCandidate } from './link-candidates';
import { parseWikiQuery } from '@zznote/editor';
import { ref } from 'vue';

/** 联想状态。`null` 表示弹层关闭。 */
export interface LinkState {
  /** 视口坐标（弹层定位）。 */
  x: number;
  y: number;
  /** `[[` 之后已输入的字符。 */
  query: string;
  /** `[[` 在文档里的绝对位置。 */
  start: number;
  candidates: SuggestCandidate[];
}

/** 编辑器需要提供的最小接口（避免把整个 Tiptap 类型引进来）。 */
export interface WikiEditor {
  state: {
    selection: { from: number; empty: boolean; $from: { start: () => number } };
    doc: { textBetween: (from: number, to: number, blockSeparator?: string) => string };
  };
  view: { coordsAtPos: (pos: number) => { left: number; bottom: number } };
}

/** 执行插入所需的链式命令（同样只描述用到的部分）。 */
export interface WikiChain {
  focus: () => WikiChain;
  insertContentAt: (range: { from: number; to: number }, content: string) => WikiChain;
  run: () => boolean;
}

export interface WikiEditorCommands {
  chain: () => WikiChain;
  commands: { setTextSelection: (pos: number) => void };
}

/** 候选来源：首次打开弹层时调用一次。 */
export type CandidateLoader = () => Promise<SuggestCandidate[]>;

export function useWikiLink(loader: CandidateLoader, onChange: () => void) {
  /** 缓存：一次会话只拉一次（笔记库切换时由 `reset` 清空）。 */
  let cache: SuggestCandidate[] | null = null;
  let pending: Promise<SuggestCandidate[]> | null = null;

  const state = ref<LinkState | null>(null);

  /** 清空候选缓存（切换笔记库后调用，否则会联想出已经不存在的笔记）。 */
  function reset(): void {
    cache = null;
    pending = null;
  }

  async function candidates(): Promise<SuggestCandidate[]> {
    if (cache) return cache;
    // 并发去重：用户连打 `[[` 时不要发多次 IPC。
    pending ??= loader().then((items) => {
      cache = items;
      pending = null;
      return items;
    });
    return pending;
  }

  /**
   * 每次文档变更后调用：判断光标是否在未闭合的 `[[` 里，是就打开/更新弹层。
   *
   * 只看「光标所在块的起始 → 光标」这一段，所以列表项、引用、表格单元格
   * 里的输入同样有效，也不依赖任何 DOM 选择器。
   */
  function maybeOpen(editor: WikiEditor): void {
    const { from, empty, $from } = editor.state.selection;
    if (!empty) {
      state.value = null;
      return;
    }

    const blockStart = $from.start();
    const before = editor.state.doc.textBetween(blockStart, from, '\n');
    const parsed = parseWikiQuery(before);
    if (!parsed) {
      state.value = null;
      return;
    }

    const coords = editor.view.coordsAtPos(from);
    const next = {
      x: coords.left,
      y: coords.bottom + 4,
      query: parsed.query,
      start: blockStart + parsed.start,
    };

    if (state.value) {
      // 已打开时只更新位置与查询串：重建会让弹层里的输入框失焦，
      // 用户就再也打不进字了。
      state.value = { ...state.value, ...next };
      return;
    }

    state.value = { ...next, candidates: [] };
    void candidates().then((items) => {
      // 等待期间用户可能已经关掉弹层。
      if (state.value) state.value = { ...state.value, candidates: items };
    });
  }

  function close(): void {
    state.value = null;
  }

  /**
   * 插入双链：把 `[[query` 换成 `[[名字]]`，光标落在链接之后。
   *
   * 用 `insertContentAt({from,to})` 而不是「先删再插」：两次命令会让
   * undo 变成两步，用户按一次 Cmd+Z 只能撤掉一半。
   */
  function insert(editor: WikiEditorCommands, value: string): void {
    const current = state.value;
    state.value = null;
    if (!current) return;

    const selection = (editor as unknown as { state: { selection: { from: number } } }).state
      .selection;
    const typedEnd = current.start + 2 + current.query.length;
    const text = `[[${value}]]`;

    editor
      .chain()
      .focus()
      .insertContentAt({ from: current.start, to: Math.max(typedEnd, selection.from) }, text)
      .run();

    // `insertContentAt` 会选中刚插入的内容，这里把光标移到链接后面。
    editor.commands.setTextSelection(current.start + text.length);
    onChange();
  }

  return { state, maybeOpen, insert, close, reset };
}
