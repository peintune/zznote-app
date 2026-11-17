/**
 * 用 AI 层实现判定函数（RET-02 × AI-01 × AI-03，AI-10 接入问笔记）。
 *
 * ## 为什么在 `apps/desktop` 而不是 `packages/retrieval`
 *
 * 依赖方向规则（`.dependency-cruiser.mjs`）把 `retrieval` 限定为「只依赖
 * index/core/shared」，理由是**它必须保持纯 Node，供 MCP 进程与评测脚本复用**。
 * 而这一层要 import `@zznote/ai`——正好违反那条规则。
 *
 * 放在 app 层是正确的位置：它是「把 AI 接进检索」的**胶水**，
 * 属于产品侧的组装逻辑，不是检索算法本身。`packages/retrieval` 只定义
 * `JudgeFn` 接口，谁来满足它由调用方决定。
 *
 * ## 这一层必须做对的四件事（AI-10）
 *
 * 1. **把已选证据与 `missing` 一起交给模型。** 多跳的前提是「判第 2 跳候选时
 *    知道第 1 跳已经选了什么、还缺什么」。少了这两样，桥接段就只能凭自身判分。
 * 2. **已选证据与候选用不同的编号。** 两处都写 `[1]` 会让模型回传的 `id`
 *    有歧义，映射回错误的段落。
 * 3. **解析失败重试 1 次（手册 08），仍失败就抛错。** 由 `DeepRetriever` 走降级路径
 *    并把 `trace.degraded` 置真，界面才会提示「本次为快速检索」。
 *    **不能**吞掉错误后返回「全部相关」——那会让用户把一次失败的检索当成正常结果。
 * 4. **请求走注入的 `generate`（即 `AiQueue`）**，不直接调 provider，
 *    这样并发上限、排队与取消对判定请求同样生效。
 *
 * ## 熔断
 *
 * 网络或鉴权失败（`generate` 抛错）说明服务本身不可用，同一次检索里后面的
 * 判定几乎必然同样失败，每次还要等超时。所以第一次失败后，这个判定器实例上的
 * 后续调用直接抛同一个错误。**一次提问新建一个实例**，熔断状态不会跨提问残留。
 * 注意：只对 `generate` 失败熔断；输出解析失败是模型的偶发问题，不熔断。
 */

import { PromptRegistry, checkShape, parseJsonOutput, type ChatMessage } from '@zznote/ai';
import type { Evidence, JudgeFn, JudgeInput, JudgeOutput } from '@zznote/retrieval';

/** 注入的生成函数（返回文本）。 */
export type JudgeGenerate = (
  messages: ChatMessage[],
  options: { signal?: AbortSignal; requestOptions: Record<string, unknown> },
) => Promise<string>;

/** 判定器的依赖。 */
export interface JudgeDeps {
  /** 生成文本。生产环境接 `generateText(…, 'judge')`，即走 `AiQueue`。 */
  generate: JudgeGenerate;
  registry?: PromptRegistry;
  /** 每段截断字符数（与 `Budget.candidateChars` 默认值一致）。 */
  candidateChars?: number;
}

/** 判定预设 id。 */
const JUDGE_PRESET = 'judge_evidence';

/** 送判定时单段截断（控制 token）。 */
function clip(text: string, chars: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  const characters = Array.from(single);
  return characters.length <= chars ? single : `${characters.slice(0, chars).join('')}…`;
}

/** 证据的出处标签：路径加标题路径，帮模型分清「同一篇的不同小节」。 */
function origin(item: Evidence): string {
  return item.headingPath ? `${item.path} ${item.headingPath}` : item.path;
}

/**
 * 渲染已选证据。编号用「已选 n」，**不用** `[n]`——`[n]` 留给候选，
 * 两处同号会让模型回传的 `id` 指向哪一边变得含糊。
 */
function formatContext(items: Evidence[], chars: number): string {
  if (items.length === 0) return '（无）';
  return items
    .map((item, index) => `已选${index + 1} (${origin(item)}) ${clip(item.text, chars)}`)
    .join('\n\n');
}

/** 渲染候选。编号 `[n]` 就是模型要回传的 `id`。 */
function formatCandidates(items: Evidence[], chars: number): string {
  return items
    .map((item, index) => `[${index + 1}] (${origin(item)}) ${clip(item.text, chars)}`)
    .join('\n\n');
}

/**
 * 构造一个判定函数。返回值直接满足 `DeepRetriever` 要的 `JudgeFn` 形状。
 *
 * **每次提问构造一个新的**（熔断状态挂在实例上）。
 */
export function createAiJudge(deps: JudgeDeps): JudgeFn {
  const registry = deps.registry ?? new PromptRegistry();
  const chars = deps.candidateChars ?? 600;
  const schema = registry.get(JUDGE_PRESET)?.outputSchema ?? {};

  /** 第一次 `generate` 失败的原因；有值表示服务不可用，后续调用直接抛。 */
  let unavailable: Error | null = null;

  const call = async (
    messages: ChatMessage[],
    signal: AbortSignal | undefined,
  ): Promise<string> => {
    if (unavailable) throw unavailable;
    try {
      return await deps.generate(messages, {
        ...(signal ? { signal } : {}),
        // 判定要稳定可复现：temperature 直接给 0。
        requestOptions: { temperature: 0 },
      });
    } catch (caught) {
      unavailable = caught instanceof Error ? caught : new Error(String(caught));
      throw unavailable;
    }
  };

  return async (input: JudgeInput): Promise<JudgeOutput> => {
    // 候选带**稳定编号**：模型回传的 id 靠它映射回 chunk。
    const indexToId = new Map<number, string>();
    input.candidates.forEach((item, index) => indexToId.set(index + 1, item.id));

    const messages = registry.buildMessages(JUDGE_PRESET, {
      question: input.question,
      context: formatContext(input.context, chars),
      candidates: formatCandidates(input.candidates, chars),
      missing: input.missing.trim() === '' ? '（无）' : input.missing.trim(),
    });

    const first = await call(messages, input.signal);
    let parsed = tryParse(first, schema);
    let output = first;

    if (!parsed) {
      // 只加一句约束，不重写整个 Prompt：两次调用的语义要保持一致，才好对账。
      const retryMessages = messages.map((message) =>
        message.role === 'system'
          ? { ...message, content: `${message.content}\n\n请只输出 JSON，不要任何其他文字。` }
          : message,
      );
      output = await call(retryMessages, input.signal);
      parsed = tryParse(output, schema);
    }
    // 两次都解析不出：抛错，由 `DeepRetriever` 降级并标记 `trace.degraded`。
    if (!parsed) throw new Error('判定模型两次都没有输出可解析的 JSON');

    const items: JudgeOutput['items'] = [];
    for (const item of parsed.items) {
      // 模型可能回传不在本批范围内的编号，映射不到就丢掉。
      const id = indexToId.get(item.id);
      if (id === undefined) continue;
      items.push({ id, score: clamp01(item.score), role: normalizeRole(item.role) });
    }

    return {
      items,
      sufficient: parsed.sufficient,
      missing: parsed.missing,
      inputTokens: estimateTokens(messages, output),
    };
  };
}

/** 解析后的判定结果（已把常见的类型偏差纠正过来）。 */
interface ParsedJudge {
  items: { id: number; score: number; role: unknown }[];
  sufficient: boolean;
  missing: string;
}

/**
 * 解析 + 形状检查；不合格返回 null。
 *
 * 先纠正模型常见的类型偏差再校验：`"id": "3"`、`"score": "0.8"` 这类
 * 数字写成字符串的情况很普遍，按严格类型拒绝会让「基本能用」的结果白白重试。
 */
function tryParse(text: string, schema: Record<string, unknown>): ParsedJudge | null {
  let value: unknown;
  try {
    value = parseJsonOutput(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  const record = value as Record<string, unknown>;
  if (Array.isArray(record.items)) {
    record.items = record.items.map((entry) => coerceItem(entry));
  }
  if (checkShape(record, schema).length > 0) return null;

  const items = record.items as { id: number; score: number; role: unknown }[];
  // 空数组不是有效判定：拿它没法推进检索，按失败处理（走重试，再不行降级）。
  if (items.length === 0) return null;

  return {
    items,
    sufficient: record.sufficient === true,
    missing: typeof record.missing === 'string' ? record.missing : '',
  };
}

/**
 * 在形状校验**之前**纠正条目里的常见偏差。
 *
 * - `id` / `score` 写成字符串的数字（`"3"`、`"0.8"`）转回数字；
 * - `role` 大小写、空白、拼错归一成合法值。
 *
 * 必须在 `checkShape` 之前做：`checkShape` 会拒绝不在枚举里的 `role`，
 * 于是 `ANSWER` 这种变体会让**整批**判定被判失败、白白重试一次再降级，
 * 而不是只把这一条当作不相关。
 */
function coerceItem(entry: unknown): unknown {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return entry;
  const copy = { ...(entry as Record<string, unknown>) };
  for (const key of ['id', 'score'] as const) {
    const raw = copy[key];
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
      copy[key] = Number(raw);
    }
  }
  if ('role' in copy) copy.role = normalizeRole(copy.role);
  return copy;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 归一化 role：未知或拼错的一律当 irrelevant——宁可少一条证据，也不让垃圾进 context。 */
function normalizeRole(value: unknown): Evidence['role'] {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (text === 'answer' || text === 'bridge' || text === 'irrelevant') return text;
  return 'irrelevant';
}

/**
 * 粗略估算输入 token。
 *
 * 中文约 1 token/字，其余约 4 字符/token。精度够做成本统计；
 * 真实值要服务端返回 `usage`，而流式时常拿不到。
 */
function estimateTokens(messages: ChatMessage[], output: string): number {
  const input = messages.map((message) => message.content).join('');
  let chinese = 0;
  for (const char of input) {
    if (/[一-鿿]/.test(char)) chinese += 1;
  }
  const others = input.length - chinese;
  return Math.round(chinese + others / 4 + output.length / 4);
}
