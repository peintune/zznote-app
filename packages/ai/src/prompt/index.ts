/**
 * Prompt 注册表（AI-03）。
 *
 * - `template.ts`：变量渲染与校验
 * - `editing.ts` / `writing.ts` / `knowledge.ts`：内置预设（三类）
 * - `registry.ts`：注册表、自定义预设、消息构建、自检
 * - `json.ts`：结构化输出的宽松解析与形状检查
 */

export { EDITING_PRESETS } from './editing';
export { JsonOutputError, checkShape, extractJson, parseJsonOutput } from './json';
export { KNOWLEDGE_PRESETS, NO_EVIDENCE } from './knowledge';
export { BUILTIN_PRESETS, FREE_CUSTOM_LIMIT, PromptRegistry, schemaHint } from './registry';
export type { CustomPresetInput } from './registry';
export { PromptTemplateError, renderPrompt, templateVariables, validateTemplate } from './template';
export type { PromptPreset } from './template';
export { WRITING_PRESETS } from './writing';
