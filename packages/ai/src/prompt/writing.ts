/**
 * 写作类内置 Prompt 预设（AI-03）。
 *
 * 这些是「从零生成一篇」的模板，与编辑类的关键差别：
 * 输入通常只有一句要求（`{{topic}}`），输出是完整结构，所以 Prompt 要**给结构**
 * 而不是给风格要求——不给结构的模型输出会变成一大段没有标题的散文。
 *
 * 各模板的「必备要素」按中文写作的实际惯例写（周报要「完成/问题/计划」、
 * 竞品分析要「对比维度」），而不是泛泛的「写得好一点」。
 */

import type { PromptPreset } from './template';

/** 所有写作类共用的系统提示。 */
const WRITING_SYSTEM = [
  '你是一位擅长结构化写作的中文作者。',
  '用 Markdown 输出，用标题分层。',
  '不要写开场白与总结语，直接给正文。',
  '不要编造具体数据；需要数据时用「【待补充】」占位。',
].join('\n');

/** 写作类预设。 */
export const WRITING_PRESETS: PromptPreset[] = [
  {
    id: 'writing-outline',
    label: '大纲',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: WRITING_SYSTEM,
    user: `请为主题「{{topic}}」写一份写作大纲。
要求：3–5 个一级要点，每个要点下 2–3 个二级要点，每个二级要点用一句话说明要讲什么。`,
    variables: ['topic'],
    hint: '3–5 个要点的大纲',
  },
  {
    id: 'writing-brainstorm',
    label: '头脑风暴',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: WRITING_SYSTEM,
    user: `围绕「{{topic}}」做头脑风暴，给出 10 个具体想法。
要求：每个想法一句话，尽量覆盖不同角度（不要 10 个都是同一类），不要评价好坏。`,
    variables: ['topic'],
    hint: '10 个不同角度的想法',
  },
  {
    id: 'writing-marketing',
    label: '营销方案',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: WRITING_SYSTEM,
    user: `为「{{topic}}」写一份营销方案，包含：目标人群、核心卖点（3 条）、渠道组合、节奏安排、衡量指标。
每条都要具体可执行，不要写「提升品牌影响力」这种空话。`,
    variables: ['topic'],
    hint: '目标/卖点/渠道/节奏/指标',
  },
  {
    id: 'writing-travel',
    label: '旅行计划',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: WRITING_SYSTEM,
    user: `为「{{topic}}」写一份旅行计划，按天列出安排（上午/下午/晚上），并标注：
- 交通方式与大致耗时
- 每个点的建议停留时间
- 一条注意事项

不要编造票价与营业时间，不确定的用「【待确认】」。`,
    variables: ['topic'],
    hint: '按天排的行程 + 注意事项',
  },
  {
    id: 'writing-competitor',
    label: '竞品分析',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: WRITING_SYSTEM,
    user: `为「{{topic}}」写一份竞品分析，包含：
1. 对比维度（先给出你认为重要的 4–6 个维度）
2. 逐维度对比（用表格）
3. 差异化机会（2–3 条）

只对比你确实了解的竞品；不了解的不要写。`,
    variables: ['topic'],
    hint: '维度 → 表格对比 → 机会',
  },
  {
    id: 'writing-xiaohongshu',
    label: '小红书',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: [
      WRITING_SYSTEM,
      '小红书风格：口语化、有具体细节、适度用表情符号、段落短。',
      '标题要有信息量（不要纯标题党），正文 300–600 字。',
    ].join('\n'),
    user: `以「{{topic}}」为主题写一篇小红书笔记，包含标题、正文、5 个话题标签。`,
    variables: ['topic'],
    hint: '口语化笔记 + 话题标签',
  },
  {
    id: 'writing-weekly',
    label: '周报',
    purpose: 'chat',
    version: 1,
    group: 'writing',
    system: WRITING_SYSTEM,
    user: `根据下面的工作记录写一份周报，分三部分：
1. **本周完成**（按项目分组，每条写清结果而不只是动作）
2. **问题与风险**（没有就写「无」，不要硬凑）
3. **下周计划**（3–5 条，每条要可验收）

工作记录：
{{note}}`,
    variables: ['note'],
    hint: '完成/风险/计划三段式',
  },
];
