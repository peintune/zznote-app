/**
 * Prompt 注册表（AI-03）。
 *
 * 负责三件事：
 * 1. **内置预设的注册与查找**（按 id、按分组、按用途）；
 * 2. **用户自定义预设**的合并与数量限制（免费版 3 个 / Pro 不限）；
 * 3. **把预设 + 变量渲染成消息数组**（含 `outputSchema` 的形状提示）。
 *
 * ## 为什么 Prompt 放在客户端而不是服务端
 *
 * 旧版把 Prompt 放在服务端拼装。改到客户端有三个好处（手册 07）：
 * 自备 Key 也能用（不经服务端）、能做版本管理、能做 golden 测试。
 * 代价是 Prompt 会随包分发——这些 Prompt 没有商业秘密，代价可接受。
 */

import type { ChatMessage } from '../types';
import { EDITING_PRESETS } from './editing';
import { KNOWLEDGE_PRESETS } from './knowledge';
import {
  PromptTemplateError,
  renderPrompt,
  templateVariables,
  validateTemplate,
  type PromptPreset,
} from './template';
import { WRITING_PRESETS } from './writing';

/** 全部内置预设。 */
export const BUILTIN_PRESETS: readonly PromptPreset[] = [
  ...EDITING_PRESETS,
  ...WRITING_PRESETS,
  ...KNOWLEDGE_PRESETS,
];

/** 免费版自定义预设上限（手册 07）。 */
export const FREE_CUSTOM_LIMIT = 3;

/**
 * 把 `outputSchema` 变成「输出形状提示」。
 *
 * 为什么不用严格 JSON Schema 请求参数（`response_format: { type: 'json_schema' }`）：
 * 多数国产网关不支持，且部分支持的实现会拒绝额外字段导致请求失败。
 * 折中做法是**把 schema 写进 system** 让模型照着输出，解析时再宽松校验。
 * 这条规则写在这里而不是每个预设里，是为了让所有结构化预设行为一致。
 */
export function schemaHint(schema: Record<string, unknown>): string {
  return [
    '输出必须是合法 JSON，形状如下（不要加 Markdown 代码围栏）：',
    JSON.stringify(schema),
  ].join('\n');
}

/** 自定义预设的存储形状（比内置的少几个字段）。 */
export interface CustomPresetInput {
  id: string;
  label: string;
  user: string;
  system?: string;
  variables: string[];
}

/**
 * 注册表。
 *
 * 内置预设**不可修改**：用户可以复制一份改成自定义，但内置的那份永远是原样。
 * 否则「我改了润色的 Prompt」这种状态无法回滚，也无法与别人的结果对比。
 */
export class PromptRegistry {
  private readonly custom = new Map<string, PromptPreset>();

  constructor(private readonly builtins: readonly PromptPreset[] = BUILTIN_PRESETS) {}

  /** 全部预设（内置 + 自定义），内置在前。 */
  list(): PromptPreset[] {
    return [...this.builtins, ...this.custom.values()];
  }

  /** 按分组列出。 */
  byGroup(group: PromptPreset['group']): PromptPreset[] {
    return this.list().filter((preset) => preset.group === group);
  }

  /** 按用途列出（决定用哪个模型档）。 */
  byPurpose(purpose: PromptPreset['purpose']): PromptPreset[] {
    return this.list().filter((preset) => preset.purpose === purpose);
  }

  get(id: string): PromptPreset | undefined {
    return this.builtins.find((preset) => preset.id === id) ?? this.custom.get(id);
  }

  /** 是否为内置（界面据此禁用「删除」）。 */
  isBuiltin(id: string): boolean {
    return this.builtins.some((preset) => preset.id === id);
  }

  /**
   * 保存一个自定义预设。
   *
   * `limit` 由调用方按授权决定（免费 3 / Pro 不限）。更新已有预设时不受上限约束
   * ——否则用户有 3 个时连改一个字都改不了。
   */
  saveCustom(input: CustomPresetInput, options: { limit?: number } = {}): PromptPreset {
    if (this.isBuiltin(input.id)) {
      throw new Error('内置预设不能覆盖，请换一个 id。');
    }
    const existing = this.custom.get(input.id);
    const limit = options.limit ?? Number.POSITIVE_INFINITY;
    if (!existing && this.custom.size >= limit) {
      throw new Error(`免费版最多保存 ${limit} 个自定义预设，请先删除一个或升级。`);
    }

    const system = input.system ?? '';
    const validation = validateTemplate(input.user, input.variables);
    if (!validation.ok) throw new PromptTemplateError(validation.problems.join('；'));
    // system 里也可能带变量，同样要校验，否则运行时才炸。
    const systemCheck = validateTemplate(system === '' ? '占位' : system, input.variables);
    if (!systemCheck.ok) throw new PromptTemplateError(systemCheck.problems.join('；'));

    const preset: PromptPreset = {
      id: input.id,
      label: input.label.trim() === '' ? input.id : input.label.trim(),
      purpose: 'chat',
      version: (existing?.version ?? 0) + 1,
      group: 'editing',
      system,
      user: input.user,
      variables: [...input.variables],
      hint: '自定义预设',
    };
    this.custom.set(input.id, preset);
    return preset;
  }

  /** 删除自定义预设（内置的删除会被拒绝）。 */
  removeCustom(id: string): boolean {
    if (this.isBuiltin(id)) throw new Error('内置预设不能删除。');
    return this.custom.delete(id);
  }

  /** 自定义预设数量（配额检查用）。 */
  customCount(): number {
    return this.custom.size;
  }

  /**
   * 渲染成消息数组，可直接交给 `generate()`。
   *
   * 顺序固定为 `system` → 可选 schema 提示 → `user`。
   * schema 提示放在 system 里而不是 user 里：user 是任务描述，
   * 混进输出格式要求会让模型误以为这是任务的一部分。
   */
  buildMessages(id: string, values: Record<string, string>): ChatMessage[] {
    const preset = this.get(id);
    if (!preset) throw new Error(`没有这个 Prompt 预设：${id}`);

    const systemParts: string[] = [];
    if (preset.system.trim() !== '') systemParts.push(renderPrompt(preset.system, values));
    if (preset.outputSchema) systemParts.push(schemaHint(preset.outputSchema));

    const messages: ChatMessage[] = [];
    if (systemParts.length > 0)
      messages.push({ role: 'system', content: systemParts.join('\n\n') });
    messages.push({ role: 'user', content: renderPrompt(preset.user, values) });
    return messages;
  }

  /** 某预设需要哪些变量（UI 据此渲染输入框 / 判断能否触发）。 */
  variablesOf(id: string): string[] {
    const preset = this.get(id);
    return preset ? [...preset.variables] : [];
  }

  /**
   * 自检：内置预设的模板变量必须与声明的 `variables` 一致。
   *
   * 这是给测试用的守门员——新增预设时最容易忘记同步 `variables`，
   * 结果是界面不显示那个输入框、`buildMessages` 却要求它，运行时才炸。
   */
  audit(): string[] {
    const problems: string[] = [];
    const ids = new Set<string>();

    for (const preset of this.builtins) {
      if (ids.has(preset.id)) problems.push(`预设 id 重复：${preset.id}`);
      ids.add(preset.id);

      const used = [...templateVariables(preset.user), ...templateVariables(preset.system)];
      const declared = new Set(preset.variables);
      for (const name of used) {
        if (!declared.has(name))
          problems.push(`${preset.id}：模板用了 ${name} 但未在 variables 声明`);
      }
      for (const name of declared) {
        if (!used.includes(name))
          problems.push(`${preset.id}：variables 声明了 ${name} 但模板没用`);
      }
      if (preset.requiresSelection && !preset.variables.includes('selection')) {
        problems.push(`${preset.id}：requiresSelection 但 variables 里没有 selection`);
      }
      if (preset.outputSchema && !preset.system.includes('JSON')) {
        // 有 schema 却没在 system 里提 JSON，模型很可能不按 JSON 输出。
        problems.push(`${preset.id}：有 outputSchema 但 system 里没提 JSON`);
      }
    }
    return problems;
  }
}
