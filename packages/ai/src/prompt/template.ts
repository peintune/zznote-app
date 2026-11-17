/**
 * Prompt 模板渲染（AI-03）。
 *
 * 与 `@zznote/core` 的**笔记模板**（`{{date}}`）是两套东西，刻意不共用：
 *
 * | | 笔记模板 | Prompt 模板 |
 * |---|---|---|
 * | 未知变量 | **原样保留**（用户能看见拼错的名字） | **报错** |
 * | 值里有 `{{}}` | 不再递归替换 | 不再递归替换 |
 * | 失败时机 | 渲染时静默保留 | 保存时即校验 + 渲染时抛错 |
 *
 * 未知变量在 Prompt 里必须报错：`{{selecton}}` 拼错后原样发给模型，既浪费 token
 * 又让模型困惑（它可能真的按字面理解），而用户只会觉得「AI 不好使」。
 *
 * ## 只认 `{{标识符}}`
 *
 * 模板里常有 JSON 示例（`{"path": "a.md"}`），所以只有 `{{` + 合法标识符 + `}}`
 * 才算变量。`{{` 后面跟的不是标识符就当作字面文本，这样 JSON 示例不会误伤。
 */

import type { Purpose } from '../settings';

/** 变量名允许的字符：中文也行（`{{选中内容}}`）。 */
const VARIABLE = /\{\{\s*([\p{L}\p{N}_.-]+)\s*\}\}/gu;

/** 模板语法错误（保存时就能发现）。 */
export class PromptTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptTemplateError';
  }
}

/** 从模板里摘出全部变量名（去重，保留出现顺序）。 */
export function templateVariables(template: string): string[] {
  const found: string[] = [];
  for (const match of template.matchAll(VARIABLE)) {
    const name = match[1]!;
    if (!found.includes(name)) found.push(name);
  }
  return found;
}

/**
 * 渲染模板。
 *
 * `values` 里缺变量时抛错而不是留空——留空会让模型把「没有选中内容」
 * 误解成「用户没提要求」，产出一段看似合理但完全不搭的回答。
 */
export function renderPrompt(template: string, values: Record<string, string>): string {
  const missing = templateVariables(template).filter((name) => values[name] === undefined);
  if (missing.length > 0) {
    throw new PromptTemplateError(`Prompt 缺少变量：${missing.join('、')}`);
  }
  // 单次替换：值里的 `{{...}}` 原样保留，不做二次渲染。
  return template.replace(VARIABLE, (_whole, name: string) => values[name] ?? '');
}

/**
 * 校验一个用户自定义模板（保存时用）。
 *
 * 允许的变量是白名单：用户自定义预设里出现别的变量名，运行时必然拿不到值。
 * 提前拦下比运行时抛错好——后者会让用户刚保存的预设立刻「用不了」。
 */
export function validateTemplate(
  template: string,
  allowed: readonly string[],
): { ok: true; variables: string[] } | { ok: false; problems: string[] } {
  if (template.trim() === '') return { ok: false, problems: ['模板不能为空'] };
  if (template.length > 20_000) return { ok: false, problems: ['模板不能超过 20,000 字符'] };

  const variables = templateVariables(template);
  const unknown = variables.filter((name) => !allowed.includes(name));
  const problems: string[] = [];
  if (unknown.length > 0) {
    problems.push(`不支持变量 ${unknown.join('、')}（可用：${allowed.join('、')}）`);
  }
  // `{{` 开了但没闭合，属于手滑，几乎肯定是想写变量。
  const unclosed = (template.match(/\{\{(?![^}]*\}\})/g) ?? []).length;
  if (unclosed > 0) problems.push('有未闭合的 `{{`');

  return problems.length > 0 ? { ok: false, problems } : { ok: true, variables };
}

/** 一个 Prompt 预设。 */
export interface PromptPreset {
  /** 稳定 id（也用于遥测与测试定位）。 */
  id: string;
  /** 展示名。 */
  label: string;
  /** 用途分档，决定用哪个模型（AI-01 的 `credentials(purpose)`）。 */
  purpose: Purpose;
  /** 版本号。改了 Prompt 就 +1，便于对照历史效果。 */
  version: number;
  /** 分类（界面分组用）。 */
  group: 'editing' | 'writing' | 'knowledge';
  /** 系统提示。留空表示不加 system 消息。 */
  system: string;
  /** 用户提示模板。 */
  user: string;
  /**
   * 期望输出为 JSON 时的 schema 提示（不是完整 JSON Schema 校验，
   * 而是「告诉模型按这个形状输出 + 解析时按这个形状宽松检查」）。
   */
  outputSchema?: Record<string, unknown>;
  /** 该预设接受的变量（白名单，供 UI 展示与校验）。 */
  variables: string[];
  /** 需要选中文字才能用（`selection` 类预设）。 */
  requiresSelection?: boolean;
  /** 一句话说明（设置页展示）。 */
  hint: string;
}
