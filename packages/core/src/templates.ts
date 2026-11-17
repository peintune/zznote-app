/**
 * 模板变量替换（ED-06）。
 *
 * 手册 04：模板目录下的 Markdown 就是模板，支持 `{{date}}`、`{{time}}`、
 * `{{title}}`、`{{cursor}}`。
 *
 * 设计要点：
 * - **`{{cursor}}` 不在这里替换成空串**。它标记「新建笔记后光标该放哪」，
 *   如果直接删掉，调用方就只能把光标丢到文末（用户还得自己滚回去）。
 *   所以这里把它替换成空串**并返回它的偏移**，让调用方精确落点。
 * - 只做纯字符串替换：不解析 Markdown、不碰文件系统，因此完全可单测。
 */

/** 替换时可用的上下文。 */
export interface TemplateContext {
  /** 当前日期。 */
  now: Date;
  /** 笔记标题（文件名去扩展名）。 */
  title: string;
}

/** 替换结果。 */
export interface TemplateResult {
  content: string;
  /** `{{cursor}}` 在**替换后**文本里的偏移；没有该占位符时为 `null`。 */
  cursor: number | null;
}

/** 两位补零。 */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** `YYYY-MM-DD`（本地时区，不用 UTC——用户写日记用的是本地日期）。 */
export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `HH:mm`。 */
export function formatTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 日期时间，`YYYY-MM-DD HH:mm`。 */
export function formatDateTime(date: Date): string {
  return `${formatDate(date)} ${formatTime(date)}`;
}

/** 所有内置变量。未知变量原样保留（见文件头说明）。 */
function variables(context: TemplateContext): Record<string, string> {
  const { now, title } = context;
  return {
    date: formatDate(now),
    time: formatTime(now),
    datetime: formatDateTime(now),
    title,
    // 常用变体：日记模板里很常见。
    year: String(now.getFullYear()),
    month: pad(now.getMonth() + 1),
    day: pad(now.getDate()),
  };
}

/** 占位符正则：`{{ name }}`，允许内部空格。 */
const PLACEHOLDER = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

/**
 * 替换模板里的变量。
 *
 * **未知变量原样保留**（`{{unknown}}` 不动）：模板是用户写的，
 * 静默清空会让用户以为「我写的变量被吃了」；保留原文至少能一眼看到拼错的名字。
 */
export function renderTemplate(template: string, context: TemplateContext): TemplateResult {
  const map = variables(context);

  /**
   * 一次遍历同时做替换与偏移记录。
   *
   * **不能**先算「`{{cursor}}` 在原始模板里的 index」再替换：前面任何变量
   * （`{{title}}` 9 字符 → `我的笔记` 4 字符）都会让后面的偏移全部失效。
   * 这里在**输出串上**累加已写长度，偏移天然正确。
   */
  let content = '';
  let cursor: number | null = null;
  let last = 0;

  const pattern = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(template)) !== null) {
    content += template.slice(last, match.index);
    const name = match[1] ?? '';

    if (name === 'cursor') {
      // 多处 `{{cursor}}` 时取第一处：光标只能有一个位置。
      if (cursor === null) cursor = content.length;
    } else {
      content += map[name] ?? match[0];
    }
    last = match.index + match[0].length;
  }
  content += template.slice(last);

  return { content, cursor };
}

/** 判断一段文本里是否含模板变量（界面可据此提示「这是模板」）。 */
export function hasTemplateVariables(text: string): boolean {
  PLACEHOLDER.lastIndex = 0;
  return PLACEHOLDER.test(text) || /\{\{\s*cursor\s*\}\}/.test(text);
}

/**
 * 每日笔记的相对路径。
 *
 * 手册 04：默认 `日记/YYYY/YYYY-MM-DD.md`。目录与文件名分开拼，
 * 是为了将来支持自定义格式时不用重写整个函数。
 */
export function dailyNotePath(date: Date, options: { folder?: string } = {}): string {
  const folder = options.folder ?? '日记';
  const year = String(date.getFullYear());
  return `${folder}/${year}/${formatDate(date)}.md`;
}

/**
 * 收集箱（快速记录）的相对路径。
 *
 * 手册 03 的目录约定里有 `收集箱/`。**按天一个文件**而不是按天一个目录：
 * 快速记录是「先扔进去、以后再整理」，一天一个文件符合「一条时间线」的直觉，
 * 也避免一天里产生几百个碎片文件。
 */
export function inboxPath(date: Date, options: { folder?: string } = {}): string {
  const folder = options.folder ?? '收集箱';
  return `${folder}/${formatDate(date)}.md`;
}
