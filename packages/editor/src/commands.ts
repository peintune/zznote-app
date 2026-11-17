/**
 * 编辑器命令注册表（ED-04）。
 *
 * 一份数据同时驱动三处：命令菜单（工具栏下拉）、斜杠菜单（输入 `/`）、
 * 以及快捷键提示。这样「菜单里有什么」和「能执行什么」不会漂移。
 *
 * 命令只描述「做什么」，不描述「怎么画」；执行函数接收一个最小的链式接口，
 * 便于在 Node 侧单测（不需要真实 Editor）。
 */

/** 命令的可用条件。 */
export interface CommandContext {
  /** 当前块是不是标题。 */
  isHeading?: boolean;
  /** 当前是否在列表里。 */
  isInList?: boolean;
  /** 当前是否在代码块里。 */
  isInCodeBlock?: boolean;
  /** 当前是否在折叠块里。 */
  isInDetails?: boolean;
}

/** 命令分组，决定菜单里的分区顺序。 */
export type CommandGroup = 'basic' | 'format' | 'insert' | 'advanced';

/** 一条命令。 */
export interface EditorCommand {
  /** 唯一标识，菜单 key 与快捷键映射都用它。 */
  id: string;
  /** 菜单显示名。 */
  label: string;
  /** 斜杠菜单的触发词（不含 `/`）。 */
  slash?: string;
  /** 图标名（对应渲染层的 ZzIcon）。 */
  icon?: string;
  group: CommandGroup;
  /** 额外检索词，供斜杠菜单模糊匹配（拼音、英文、别名）。 */
  keywords?: string[];
  /** 是否在给定上下文里可用。省略表示总是可用。 */
  available?: (context: CommandContext) => boolean;
  /** 执行命令。参数是最小链式接口，便于单测。 */
  run: (editor: CommandRunner) => void;
}

/**
 * 最小链式接口。
 *
 * 只声明本仓库用到的命令，避免把 Tiptap 的完整类型泄漏到注册表里
 * （那会让单测必须 mock 整个 Editor）。
 */
export interface CommandRunner {
  focus: () => CommandRunner;
  toggleBold: () => CommandRunner;
  toggleItalic: () => CommandRunner;
  toggleStrike: () => CommandRunner;
  toggleCode: () => CommandRunner;
  toggleHeading: (attrs: { level: 1 | 2 | 3 | 4 }) => CommandRunner;
  setParagraph: () => CommandRunner;
  toggleBulletList: () => CommandRunner;
  toggleOrderedList: () => CommandRunner;
  toggleBlockquote: () => CommandRunner;
  toggleCodeBlock: () => CommandRunner;
  setHorizontalRule: () => CommandRunner;
  setDetails: () => CommandRunner;
  insertContent: (value: string | Record<string, unknown>) => CommandRunner;
  insertTable: (options: { rows: number; cols: number; withHeaderRow: boolean }) => CommandRunner;
  toggleTaskList: () => CommandRunner;
  /** 脚注扩展提供：在光标处放引用，并在文末追加空定义（见 `footnote.ts`）。 */
  insertFootnote: () => CommandRunner;
  /** Mathematics 扩展提供的命令；用 `insertContent('$$...$$')` 只会插入纯文本。 */
  insertBlockMath: (options: { latex: string }) => CommandRunner;
  insertInlineMath: (options: { latex: string }) => CommandRunner;
  run: () => boolean;
}

export const COMMANDS: readonly EditorCommand[] = [
  // ---- 基础块 ----
  {
    id: 'paragraph',
    label: '正文',
    slash: '正文',
    icon: 'note',
    group: 'basic',
    keywords: ['text', 'p', 'zhengwen'],
    run: (editor) => void editor.setParagraph().run(),
  },
  {
    id: 'heading-1',
    label: '一级标题',
    slash: 'h1',
    icon: 'outline',
    group: 'basic',
    keywords: ['heading', 'title', 'biaoti'],
    run: (editor) => void editor.toggleHeading({ level: 1 }).run(),
  },
  {
    id: 'heading-2',
    label: '二级标题',
    slash: 'h2',
    icon: 'outline',
    group: 'basic',
    keywords: ['heading', 'biaoti'],
    run: (editor) => void editor.toggleHeading({ level: 2 }).run(),
  },
  {
    id: 'heading-3',
    label: '三级标题',
    slash: 'h3',
    icon: 'outline',
    group: 'basic',
    keywords: ['heading', 'biaoti'],
    run: (editor) => void editor.toggleHeading({ level: 3 }).run(),
  },
  {
    id: 'bullet-list',
    label: '无序列表',
    slash: 'ul',
    icon: 'outline',
    group: 'basic',
    keywords: ['list', 'bullet', 'liebiao'],
    run: (editor) => void editor.toggleBulletList().run(),
  },
  {
    id: 'ordered-list',
    label: '有序列表',
    slash: 'ol',
    icon: 'outline',
    group: 'basic',
    keywords: ['list', 'ordered', 'liebiao'],
    run: (editor) => void editor.toggleOrderedList().run(),
  },
  {
    id: 'blockquote',
    label: '引用',
    slash: 'quote',
    icon: 'outline',
    group: 'basic',
    keywords: ['quote', 'yinyong'],
    run: (editor) => void editor.toggleBlockquote().run(),
  },
  {
    id: 'code-block',
    label: '代码块',
    slash: 'code',
    icon: 'note',
    group: 'basic',
    keywords: ['code', 'daima'],
    run: (editor) => void editor.toggleCodeBlock().run(),
  },
  {
    id: 'divider',
    label: '分割线',
    slash: 'hr',
    icon: 'outline',
    group: 'basic',
    keywords: ['divider', 'hr', 'fengexian'],
    run: (editor) => void editor.setHorizontalRule().run(),
  },

  // ---- 行内格式 ----
  {
    id: 'bold',
    label: '粗体',
    icon: 'note',
    group: 'format',
    keywords: ['bold', 'strong', 'cuti'],
    run: (editor) => void editor.toggleBold().run(),
  },
  {
    id: 'italic',
    label: '斜体',
    icon: 'note',
    group: 'format',
    keywords: ['italic', 'xieti'],
    run: (editor) => void editor.toggleItalic().run(),
  },
  {
    id: 'strike',
    label: '删除线',
    icon: 'note',
    group: 'format',
    keywords: ['strike', 'shanchu'],
    run: (editor) => void editor.toggleStrike().run(),
  },
  {
    id: 'inline-code',
    label: '行内代码',
    icon: 'note',
    group: 'format',
    keywords: ['code', 'hangnei'],
    run: (editor) => void editor.toggleCode().run(),
  },

  // ---- 插入 ----
  {
    id: 'details',
    label: '折叠块',
    slash: 'details',
    icon: 'chevron',
    group: 'insert',
    keywords: ['details', 'toggle', 'fold', 'zhedie'],
    run: (editor) => void editor.setDetails().run(),
  },
  {
    id: 'math-inline',
    label: '行内公式',
    slash: 'math',
    icon: 'outline',
    group: 'insert',
    keywords: ['math', 'latex', 'formula', 'gongshi'],
    // 用扩展的命令而不是 insertContent：后者只会插入纯文本 `$...$`，
    // 不会被 Math 扩展识别成 inlineMath 节点。
    run: (editor) => void editor.insertInlineMath({ latex: 'E=mc^2' }).run(),
  },
  {
    id: 'math-block',
    label: '公式块',
    slash: 'mathblock',
    icon: 'outline',
    group: 'insert',
    keywords: ['math', 'latex', 'block', 'gongshi'],
    run: (editor) =>
      void editor.insertBlockMath({ latex: '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}' }).run(),
  },
  {
    id: 'mermaid',
    label: 'Mermaid 图表',
    slash: 'mermaid',
    icon: 'outline',
    group: 'insert',
    keywords: ['mermaid', 'diagram', 'chart', 'tubiao'],
    // 插入真正的代码块（language=mermaid）。以前把整段 ``` 围栏当字符串塞进去，
    // 结果是一堆普通段落，保存时围栏还被转义坏了。实时预览还没做（要引入 mermaid 包），
    // 但落盘的 ```mermaid 围栏是对的，Obsidian 等工具能直接渲染。
    run: (editor) =>
      void editor
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'mermaid' },
          content: [{ type: 'text', text: 'graph TD\n  A[开始] --> B[结束]' }],
        })
        .run(),
  },
  {
    id: 'footnote',
    label: '脚注',
    slash: 'footnote',
    icon: 'info',
    group: 'insert',
    keywords: ['footnote', 'note', 'jiaozhu'],
    // 用扩展命令而不是 insertContent('[^1]...')：后者只会插入纯文本，
    // 保存时 `[` 还会被转义成 `\[`。
    run: (editor) => void editor.insertFootnote().run(),
  },
  {
    id: 'table',
    label: '表格',
    slash: 'table',
    icon: 'outline',
    group: 'insert',
    keywords: ['table', 'biaoge', 'grid'],
    run: (editor) => void editor.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'task-list',
    label: '任务列表',
    slash: 'todo',
    icon: 'outline',
    group: 'basic',
    keywords: ['task', 'todo', 'checklist', 'renwu', 'daiban'],
    run: (editor) => void editor.toggleTaskList().run(),
  },
];

/**
 * 按前缀过滤斜杠命令。
 *
 * 匹配顺序：`slash` 前缀 → `label` 包含 → `keywords` 包含。
 * 返回按分组排序的扁平列表，由渲染层决定怎么分组展示。
 */
export function filterCommands(query: string, context: CommandContext = {}): EditorCommand[] {
  const keyword = query.trim().toLowerCase();

  const usable = COMMANDS.filter((command) => command.available?.(context) ?? true);
  if (!keyword) return [...usable];

  const scored = usable
    .map((command) => ({ command, score: matchScore(command, keyword) }))
    .filter((item) => item.score > 0);

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.command);
}

/** 匹配打分：越大越靠前，0 表示不匹配。 */
function matchScore(command: EditorCommand, keyword: string): number {
  if (command.slash?.toLowerCase() === keyword) return 100;
  if (command.slash?.toLowerCase().startsWith(keyword)) return 80;
  if (command.label.toLowerCase().includes(keyword)) return 60;
  if (command.keywords?.some((word) => word.startsWith(keyword))) return 40;
  if (command.keywords?.some((word) => word.includes(keyword))) return 20;
  return 0;
}

/** 按分组归集，供菜单渲染。 */
export function groupCommands(commands: readonly EditorCommand[]): {
  group: CommandGroup;
  commands: EditorCommand[];
}[] {
  const order: CommandGroup[] = ['basic', 'format', 'insert', 'advanced'];
  return order
    .map((group) => ({
      group,
      commands: commands.filter((command) => command.group === group),
    }))
    .filter((entry) => entry.commands.length > 0);
}

/** 分组显示名。 */
export const GROUP_LABELS: Record<CommandGroup, string> = {
  basic: '基础块',
  format: '行内格式',
  insert: '插入',
  advanced: '高级',
};
