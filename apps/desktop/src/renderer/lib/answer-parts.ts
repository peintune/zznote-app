/**
 * 把回答切成「文字 + 引用」片段（从 `AskPanel.vue` 抽出，AI-10）。
 *
 * 支持 `[1]` / `[1,2]` / `[1-3]`。**越界编号退化成文字**（不渲染成链接）——
 * 渲染成链接会让用户点到一个错误的笔记，比没有链接更糟。这条与
 * `@zznote/ai` 的 `parseCitations` 是同一条规矩；渲染进程不能 import `@zznote/ai`
 * （依赖规则：ai 含密钥与网络逻辑），所以这里自带一份只做渲染的实现。
 */

/** 回答里的一个片段：要么是文字，要么是一组引用编号。 */
export interface AnswerPart {
  text: string;
  cites: number[];
}

/** `1,2` / `1-3` → 展开成编号数组（区间上限 50 条，防打爆内存）。 */
export function expandCites(raw: string): number[] {
  const out: number[] = [];
  for (const piece of raw.split(/[,，]/)) {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(piece.trim());
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (to >= from && to - from < 50) {
        for (let index = from; index <= to; index += 1) out.push(index);
      }
      continue;
    }
    const single = Number(piece.trim());
    if (Number.isInteger(single) && single > 0) out.push(single);
  }
  return out;
}

/**
 * 切片。`sourceCount` 是真实证据条数：编号超出 `1..sourceCount` 的不算引用。
 */
export function splitAnswer(answer: string, sourceCount: number): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const pattern = /\[(\d+(?:\s*[,，-]\s*\d+)*)\]/g;
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(answer)) !== null) {
    const valid = expandCites(match[1] ?? '').filter((cite) => cite >= 1 && cite <= sourceCount);
    if (valid.length === 0) continue;

    if (match.index > last) parts.push({ text: answer.slice(last, match.index), cites: [] });
    parts.push({ text: '', cites: valid });
    last = match.index + match[0].length;
  }
  if (last < answer.length) parts.push({ text: answer.slice(last), cites: [] });
  return parts;
}
