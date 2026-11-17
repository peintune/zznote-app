/**
 * Tab 补全的上下文与触发控制（AI-04）。
 *
 * 手册 04：「停止输入 800ms 后，把光标前约 2000 字、光标后约 500 字发给
 * 『补全』预设。结果以灰色 ghost text 显示，按 Tab 接受，按 Esc 或继续输入就放弃」。
 *
 * ## 三个必须做对的地方
 *
 * 1. **上下文按字符裁剪，且要按段落边界对齐**：从半个句子中间切会让模型
 *    接不上；所以裁到最近的段落/句子边界。
 * 2. **补全结果必须校验**：模型经常返回「重复光标前的文字」「带解释前缀」
 *    「整段话」——直接显示会变成非常明显的坏体验。
 * 3. **请求必须可取消**：用户继续打字时要立刻中止上一次请求，
 *    否则旧结果会在新位置弹出来。
 */

/** 上下文裁剪结果。 */
export interface CompletionContext {
  /** 光标前的文本（已裁剪）。 */
  before: string;
  /** 光标后的文本（已裁剪）。 */
  after: string;
  /** 是否被裁剪过（用于日志/调试，不影响 Prompt）。 */
  truncated: boolean;
}

/** 裁剪上限（手册 04：前 2000 / 后 500）。 */
export const BEFORE_LIMIT = 2000;
export const AFTER_LIMIT = 500;

/**
 * 裁剪上下文。
 *
 * **向前对齐到段落边界**：如果 2000 字处正好在半句话中间，往前找到最近的
 * 空行或句末标点。这样模型看到的是一段完整的话，续写质量明显更好。
 */
export function clipContext(
  textBefore: string,
  textAfter: string,
  limits: { before?: number; after?: number } = {},
): CompletionContext {
  const beforeLimit = limits.before ?? BEFORE_LIMIT;
  const afterLimit = limits.after ?? AFTER_LIMIT;

  const beforeChars = Array.from(textBefore);
  const afterChars = Array.from(textAfter);

  let before = textBefore;
  let after = textAfter;
  let truncated = false;

  if (beforeChars.length > beforeLimit) {
    const sliced = beforeChars.slice(beforeChars.length - beforeLimit).join('');
    before = alignToBoundary(sliced, 'start');
    truncated = true;
  }

  if (afterChars.length > afterLimit) {
    const sliced = afterChars.slice(0, afterLimit).join('');
    after = alignToBoundary(sliced, 'end');
    truncated = true;
  }

  return { before, after, truncated };
}

/**
 * 把片段对齐到段落/句子边界。
 *
 * `'start'` 表示片段是被**截掉头部**的（要找它开头最近的一个边界），
 * `'end'` 表示被截掉尾部。
 */
function alignToBoundary(text: string, edge: 'start' | 'end'): string {
  const BOUNDARY = /[\n。！？!?；;]/;
  if (edge === 'start') {
    // 找到第一个边界之后的位置（跳过半个句子）。
    for (let index = 0; index < Math.min(text.length, 300); index += 1) {
      if (BOUNDARY.test(text[index]!)) return text.slice(index + 1).trimStart();
    }
    return text;
  }

  // 从尾部往前找最近的边界。
  for (let index = text.length - 1; index >= Math.max(0, text.length - 300); index -= 1) {
    if (BOUNDARY.test(text[index]!)) return text.slice(0, index + 1);
  }
  return text;
}

/**
 * 校验补全结果。
 *
 * 返回 `null` 表示这个结果不该显示。规则（每条对应一种真实的坏体验）：
 * - 空结果：不显示（否则用户按 Tab 什么也没发生）；
 * - 与光标前文字重复：模型把上下文重抄了一遍；
 * - 带解释前缀（「以下是补全：」）：会在正文里留下废话；
 * - 过长（超过 3 句）：Tab 补全是「接一小段」，不是「写一整篇」。
 */
export function validateCompletion(raw: string, textBefore: string): string | null {
  const text = cleanCompletion(raw);
  if (text === '') return null;

  // 重复检测：结果的尾部与上下文的尾部重合，说明模型在复述。
  if (isRepetition(text, textBefore)) return null;

  // 句子数上限（按中文标点与英文句点算）。
  const sentences = text.split(/[。！？!?]+/).filter((part) => part.trim() !== '');
  if (sentences.length > 3) return null;

  // 字符上限：补全超过 200 字基本就是「写了一整段」，不是补全。
  if (Array.from(text).length > 200) return null;

  return text;
}

/**
 * 清理补全结果。
 *
 * 模型爱加的东西：代码围栏、「补全：」前缀、首尾引号、开头的换行。
 */
export function cleanCompletion(raw: string): string {
  let text = raw.trim();

  // 剥掉代码围栏（模型把补全当代码返回）。
  const fenced = /^```[a-z]*\n?([\s\S]*?)\n?```$/i.exec(text);
  if (fenced) text = (fenced[1] ?? '').trim();

  // 剥掉常见的解释前缀。
  //
  // 模型的实际写法很杂：「补全：X」「以下是补全：X」「以下是续写内容：X」。
  // 所以规则是「前缀词 + 可选的名词 + 冒号」，而不是固定几个字符串。
  text = text.replace(
    /^(?:以下是|下面是)?\s*(?:补全|续写|继续|改写的?内容|结果)[^：:\n]{0,6}[：:]\s*/,
    '',
  );

  // 剥掉包裹的引号（**必须是配对的**，单个引号可能是正文的一部分）。
  const quoted = /^([「『"'])([\s\S]*)([」』"'])$/.exec(text);
  if (quoted && quoted[3] === mirror(quoted[1]!)) text = quoted[2]!.trim();

  return text.trim();
}

/** 判断补全结果是否在复述上下文。 */
function isRepetition(completion: string, textBefore: string): boolean {
  const head = Array.from(completion).slice(0, 20).join('');
  if (head === '') return false;

  const tail = Array.from(textBefore).slice(-200).join('');
  // 补全的前 20 字直接出现在上下文末尾 → 它在复述。
  return tail.includes(head);
}

function mirror(quote: string): string {
  return { '「': '」', '『': '』', '"': '"', "'": "'" }[quote] ?? quote;
}
