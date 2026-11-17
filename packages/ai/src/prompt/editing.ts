/**
 * 编辑类内置 Prompt 预设（AI-03）。
 *
 * 这些是用户每天最常触发的操作，Prompt 质量直接影响「AI 好不好用」的观感。
 * 共同原则：
 *
 * 1. **只输出结果，不解释**。用户要的是替换后的文字，不是「好的，我来帮你润色：」。
 *    模型特别爱加这种前缀，会在编辑器里留下一堆没用的开场白。
 * 2. **保留 Markdown 结构**。润色不该把列表变成段落、把代码块拆掉。
 * 3. **不改变原意、不加事实**。尤其 `fix` 与 `shorten`——模型容易「顺手补全」。
 * 4. **语言跟随原文**。中文笔记不要被翻译成英文（`translate` 除外）。
 */

import type { PromptPreset } from './template';

/** 所有编辑类预设共用的系统提示前缀。 */
const EDITING_SYSTEM = [
  '你是一位专业的中文文字编辑。',
  '只输出编辑后的正文，不要任何解释、开场白或结语。',
  '保留原文的 Markdown 结构（标题、列表、代码块、链接、公式原样保留）。',
  '不要添加原文没有的事实、数字或引用。',
].join('\n');

/** 编辑类预设。 */
export const EDITING_PRESETS: PromptPreset[] = [
  {
    id: 'polish',
    label: '润色',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: EDITING_SYSTEM,
    user: `请润色下面的文字：让表达更通顺、用词更准确，但不要改变原意，也不要增删信息。

{{selection}}`,
    variables: ['selection'],
    requiresSelection: true,
    hint: '让表达更通顺，不改变原意',
  },
  {
    id: 'expand',
    label: '扩写',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: EDITING_SYSTEM,
    user: `请把下面的文字扩写得更充分：补充必要的细节与过渡，让逻辑更完整。
如果原文有明确观点，只能在原有观点上展开，**不要引入新的观点或数据**。

{{selection}}`,
    variables: ['selection'],
    requiresSelection: true,
    hint: '补充细节与过渡，不引入新观点',
  },
  {
    id: 'shorten',
    label: '精简',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: EDITING_SYSTEM,
    user: `请精简下面的文字：删掉重复与冗余的表达，保留全部关键信息与结论。

{{selection}}`,
    variables: ['selection'],
    requiresSelection: true,
    hint: '删冗余、留关键信息',
  },
  {
    id: 'fix',
    label: '纠错',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: EDITING_SYSTEM,
    user: `请修正下面文字的错别字、标点与语法问题。**只改错误，不要改写风格**。
如果没有错误，原样返回。

{{selection}}`,
    variables: ['selection'],
    requiresSelection: true,
    hint: '只改错别字与标点，不改风格',
  },
  {
    id: 'translate',
    label: '翻译',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: [
      '你是一位专业译者。',
      '只输出译文，不要任何解释。',
      '保留原文的 Markdown 结构与代码块（代码不翻译）。',
      '专有名词首次出现时用「中文（English）」的形式。',
    ].join('\n'),
    user: `请把下面的内容翻译成{{target}}：

{{selection}}`,
    variables: ['selection', 'target'],
    requiresSelection: true,
    hint: '中英互译，保留结构与代码',
  },
  {
    id: 'continue',
    label: '续写',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: [
      EDITING_SYSTEM,
      '你只输出**新增的内容**，不要重复已有内容，不要任何解释，也不要加「续写：」之类的前缀。',
    ].join('\n'),
    user: `下面是当前笔记的内容，请顺着它自然地继续写下去。保持同样的语气与详略程度。

{{note}}`,
    variables: ['note'],
    hint: '顺着当前笔记继续写',
  },
  {
    id: 'summarize',
    label: '摘要',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: [
      '你是一位擅长提炼要点的人。',
      '只输出摘要正文，不要任何解释或前缀。',
      '摘要是完整的句子或短列表，不要写成「本文介绍了……」这种空话。',
      '摘要要保持原文的 Markdown 结构（原文用列表就输出列表）。',
    ].join('\n'),
    user: `请为下面的笔记写一段摘要，控制在 150 字以内，突出结论与关键信息。

{{note}}`,
    variables: ['note'],
    hint: '150 字以内的要点摘要',
  },
  {
    id: 'explain',
    label: '解释',
    purpose: 'chat',
    version: 1,
    group: 'editing',
    system: [
      '你是一位耐心的讲解者。',
      '用通俗的语言解释，必要时举一个具体例子。',
      '不要假设读者有专业背景。',
      '直接开始解释，不要任何解释性开场白（不要写「好的，我来解释」这类话）。',
      '如果被解释的内容含 Markdown 结构，保留它。',
    ].join('\n'),
    user: `请解释下面的内容：

{{selection}}`,
    variables: ['selection'],
    requiresSelection: true,
    hint: '用通俗语言解释选中的内容',
  },
  {
    id: 'complete',
    label: 'Tab 补全',
    purpose: 'complete',
    version: 1,
    group: 'editing',
    system: [
      '你是编辑器里的行内补全引擎。',
      '只输出**接在后面的一小段文字**，最多 2 句。',
      '不要重复光标前已有的内容，不要加引号或解释。',
      '如果没什么可补的，输出空字符串。',
    ].join('\n'),
    user: `光标前的文字：
{{before}}

光标后的文字：
{{after}}

请补全光标处的内容。`,
    variables: ['before', 'after'],
    hint: '行内补全（低延迟模型）',
  },
];
