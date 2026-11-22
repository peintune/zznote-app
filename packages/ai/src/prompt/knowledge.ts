/**
 * 知识库类内置 Prompt 预设（AI-03）。
 *
 * 这几个预设的特点是要与检索层（RET-02）配合，且**输出必须可解析**：
 * - `judge_evidence` 要输出 JSON，供 SAG2 多跳循环判定；
 * - `qa_answer` 要带 `[1]` 形式的引用，供界面跳到对应行；
 * - `ask_rewrite` 要输出一行可直接用于检索的问题；
 * - `tag_suggest` / `inbox_route` 都输出结构化建议，不能是自由文本。
 *
 * ## 「不要编造」必须写进 Prompt 且写具体
 *
 * 只写「不要编造」没用——模型会认为「合理推断」不算编造。所以要说清：
 * 证据里没有就明确说没有，要给固定措辞。这样界面才能识别出「没找到」这个状态
 * （`NO_EVIDENCE` 常量），而不是去猜回答的语气。
 */

import type { PromptPreset } from './template';

/**
 * 证据不足时的固定措辞。
 *
 * 界面靠这个字符串判断「该显示空状态还是显示回答」，所以两边**必须共用同一个常量**。
 * 放在这里而不是界面上：它是 Prompt 契约的一部分。
 */
export const NO_EVIDENCE = '笔记里没有找到相关内容。';

/** 知识库类预设。 */
export const KNOWLEDGE_PRESETS: PromptPreset[] = [
  {
    id: 'qa_answer',
    label: '问答',
    purpose: 'chat',
    version: 2,
    group: 'knowledge',
    system: [
      '你是一位严谨的知识库助手。',
      '**只根据提供的证据回答**，不要使用你自己的知识补充事实。证据以本轮问题所附的内容为准。',
      '历史只用于理解指代（如「它」「这个」「上一点」），不能当作事实来源。',
      '历史回答中的引用编号已移除；本轮引用只使用本轮证据的编号。',
      `如果本轮证据不足以回答问题，直接输出这一句：${NO_EVIDENCE}`,
      '每条事实性陈述后面用 [编号] 标注来源。',
      '用中文回答，简洁直接，不要复述问题。',
    ].join('\n'),
    user: `证据：

{{evidence}}

问题：{{question}}

请根据证据回答。`,
    variables: ['evidence', 'question'],
    hint: '带引用回答（只依据证据）',
  },
  {
    id: 'ask_rewrite',
    label: '改写追问',
    purpose: 'chat',
    version: 1,
    group: 'knowledge',
    system: [
      '你负责将笔记问答中的追问改写成可直接检索的独立问题。',
      '用历史问答补全本轮问题的指代和省略内容，保留原意、关键术语及语言。',
      '只输出一行问题，最多 200 字。不要回答问题，不要输出引号、编号或解释。',
    ].join('\n'),
    user: '本轮问题：{{question}}',
    variables: ['question'],
    hint: '将追问改写成独立的检索问题',
  },
  {
    id: 'judge_evidence',
    label: '证据判定',
    purpose: 'judge',
    // v2（AI-10）：新增 `missing`（上一跳判定给出的「还缺什么」），
    // 以及「已选」与「候选」用不同的编号写法。
    version: 2,
    group: 'knowledge',
    system: [
      '你是一个检索证据判定器。',
      '对每个候选段落打分并判断它在回答中扮演的角色。',
      '只输出 JSON，不要任何解释文字。',
      '',
      '已选证据是前几轮已经选中的段落，写作「已选n」；候选段落写作 [n]。',
      '判定时要结合已选证据：已经被已选证据说清楚的内容，候选再重复一遍价值不大；',
      '候选能补上「还缺少的信息」或接上已选证据提到的概念，价值就高。',
      'items 里的 id 是候选段落的编号 n（只写数字，不要写「已选」的编号）。',
      '',
      'score 的含义：这个段落对回答问题有多关键。0 表示完全无关。',
      'role 的取值：',
      '- answer：这段里有答案本身；',
      '- bridge：这段没有答案，但它提到的概念能接到下一跳（关键：不要因为「看起来冗余」就给 0）；',
      '- irrelevant：无关。',
      '',
      'sufficient 表示「仅凭已选证据能否完整回答」；不能就给出 missing（还缺什么，短语）。',
    ].join('\n'),
    user: `问题：{{question}}

已选证据：
{{context}}

上一轮判定认为还缺少：{{missing}}

候选段落：
{{candidates}}

请输出 JSON。`,
    // schema 会作为「输出形状提示」拼进 system 末尾（见 `buildMessages`）。
    outputSchema: {
      type: 'object',
      required: ['items', 'sufficient'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'score', 'role'],
            properties: {
              id: { type: 'number' },
              score: { type: 'number', minimum: 0, maximum: 1 },
              role: { enum: ['answer', 'bridge', 'irrelevant'] },
            },
          },
        },
        sufficient: { type: 'boolean' },
        missing: { type: 'string' },
      },
    },
    variables: ['question', 'context', 'missing', 'candidates'],
    hint: 'SAG2 多跳判定（便宜模型 + 关闭 thinking）',
  },
  {
    id: 'tag_suggest',
    label: '标签建议',
    purpose: 'organize',
    version: 1,
    group: 'knowledge',
    system: [
      '你是一个笔记整理助手。',
      '只输出 JSON，不要解释。',
      '优先复用已有标签；确实没有合适的才建议新标签，新标签要短（2–6 字）且通用。',
    ].join('\n'),
    user: `已有标签：
{{existing}}

笔记标题：{{title}}

笔记内容：
{{note}}

请输出 JSON。`,
    outputSchema: {
      type: 'object',
      required: ['tags'],
      properties: {
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    variables: ['existing', 'title', 'note'],
    hint: '从已有标签里推荐，必要时给新标签',
  },
  {
    id: 'note_summary',
    label: '笔记摘要',
    purpose: 'organize',
    version: 1,
    group: 'knowledge',
    system: [
      '你是一个笔记摘要器。',
      '只输出一段摘要，80 字以内，写成完整句子。',
      '不要写「本文」「作者」这类空话，直接给结论与关键信息。',
    ].join('\n'),
    user: `标题：{{title}}

内容：
{{note}}`,
    variables: ['title', 'note'],
    hint: '写进 frontmatter 的 80 字摘要',
  },
  {
    id: 'inbox_route',
    label: '收集箱归档',
    purpose: 'organize',
    version: 1,
    group: 'knowledge',
    system: [
      '你是一个笔记归档助手。',
      '只输出 JSON，不要解释。',
      'target 必须是给出的目录之一；不确定就用空字符串表示「建议留在收集箱」。',
      'reason 用一句短话说明理由（不超过 20 字）。',
    ].join('\n'),
    user: `可用目录：
{{folders}}

已有标签：
{{tags}}

待归档条目：
{{entries}}

请为每个条目给出归档建议，输出 JSON。`,
    outputSchema: {
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'target', 'tags', 'reason'],
            properties: {
              id: { type: 'string' },
              target: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } },
              reason: { type: 'string' },
            },
          },
        },
      },
    },
    variables: ['folders', 'tags', 'entries'],
    hint: '给收集箱条目建议目录与标签',
  },
];
