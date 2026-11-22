/**
 * Prompt 注册表的 golden 测试（AI-03）。
 *
 * 手册 07 要求「每个内置预设都要有 golden 测试」。这里的做法是：
 * 用固定的输入渲染，把**渲染后的关键片段**断言下来。
 *
 * 为什么断言片段而不是断言全文：全文断言会让每次「润色一下措辞」都变成 20 个
 * 测试失败，从而没人愿意改 Prompt。片段断言锁住的是**语义要素**
 * （必须有「不要编造」、必须提到 JSON、必须带 `[编号]` 引用），措辞可以调。
 *
 * 另一半是 `audit()`：内置预设的模板变量与声明的 `variables` 必须一致。
 * 这条最容易漏，且漏了之后只会在运行时炸。
 */

import { describe, expect, it } from 'vitest';

import {
  BUILTIN_PRESETS,
  FREE_CUSTOM_LIMIT,
  NO_EVIDENCE,
  PromptRegistry,
  type PromptPreset,
} from '../src/index';

const registry = new PromptRegistry();

describe('内置预设集合', () => {
  it('自检无问题（变量声明一致 / 有 schema 必提 JSON）', () => {
    // 这一条是最有价值的守门员：新增预设时忘了同步 variables 会立刻失败。
    expect(registry.audit()).toEqual([]);
  });

  it('手册要求的预设全都在', () => {
    // 手册 07「内置预设」清单，逐项核对。
    const required = [
      'polish',
      'expand',
      'shorten',
      'fix',
      'translate',
      'continue',
      'summarize',
      'explain',
      'complete',
      'writing-outline',
      'writing-brainstorm',
      'writing-marketing',
      'writing-travel',
      'writing-competitor',
      'writing-xiaohongshu',
      'writing-weekly',
      'qa_answer',
      'ask_rewrite',
      'judge_evidence',
      'tag_suggest',
      'note_summary',
      'inbox_route',
    ];
    const ids = BUILTIN_PRESETS.map((preset) => preset.id);
    for (const id of required) expect(ids).toContain(id);
  });

  it('id 唯一', () => {
    const ids = BUILTIN_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每个预设都有 label / hint / version', () => {
    for (const preset of BUILTIN_PRESETS) {
      expect(preset.label, preset.id).toBeTruthy();
      expect(preset.hint, preset.id).toBeTruthy();
      expect(preset.version, preset.id).toBeGreaterThanOrEqual(1);
    }
  });

  it('三组都有，且用途分档合理', () => {
    expect(registry.byGroup('editing').length).toBeGreaterThan(5);
    expect(registry.byGroup('writing').length).toBeGreaterThan(5);
    expect(registry.byGroup('knowledge').length).toBeGreaterThan(3);

    // 判定必须走 judge 档（便宜模型 + 关闭 thinking）。
    expect(registry.get('judge_evidence')?.purpose).toBe('judge');
    expect(registry.get('ask_rewrite')?.purpose).toBe('chat');
    // Tab 补全必须走 complete 档（低延迟）。
    expect(registry.get('complete')?.purpose).toBe('complete');
    // 后台整理走 organize 档。
    expect(registry.get('tag_suggest')?.purpose).toBe('organize');
  });
});

describe('golden：编辑类关键要素', () => {
  const cases: { id: string; values: Record<string, string>; must: string[] }[] = [
    {
      id: 'polish',
      values: { selection: '今天开会讨论了方案' },
      must: ['润色', '不要改变原意', '今天开会讨论了方案', 'Markdown'],
    },
    {
      id: 'expand',
      values: { selection: '方案可行' },
      must: ['扩写', '不要引入新的观点', '方案可行'],
    },
    {
      id: 'shorten',
      values: { selection: '很长的内容' },
      must: ['精简', '保留全部关键信息'],
    },
    {
      id: 'fix',
      values: { selection: '这段有错别字' },
      must: ['错别字', '只改错误', '不要改写风格'],
    },
    {
      id: 'translate',
      values: { selection: 'hello', target: '中文' },
      must: ['翻译成中文', 'hello', '代码不翻译'],
    },
    {
      id: 'continue',
      values: { note: '已有的正文' },
      must: ['继续写下去', '已有的正文', '不要重复已有内容'],
    },
    {
      id: 'summarize',
      values: { note: '一篇长笔记' },
      must: ['摘要', '150 字', '一篇长笔记'],
    },
    {
      id: 'complete',
      values: { before: '前面的话', after: '后面的话' },
      must: ['前面的话', '后面的话', '最多 2 句'],
    },
  ];

  for (const item of cases) {
    it(item.id, () => {
      const messages = registry.buildMessages(item.id, item.values);
      const all = messages.map((message) => message.content).join('\n');
      for (const fragment of item.must) {
        expect(all, `${item.id} 缺少要素「${fragment}」`).toContain(fragment);
      }
    });
  }

  it('编辑类都带「只输出结果、不要解释」的约束', () => {
    // 模型特别爱加「好的，我来帮你润色：」，会在编辑器里留下没用的开场白。
    for (const preset of registry.byGroup('editing')) {
      if (preset.id === 'complete') continue;
      expect(preset.system, preset.id).toContain('不要任何解释');
    }
  });

  it('改写整段的预设要求保留 Markdown 结构', () => {
    // `complete`（Tab 补全）除外：它只补几个字，不涉及结构。
    for (const preset of registry.byGroup('editing')) {
      if (preset.id === 'complete') continue;
      const text = `${preset.system}${preset.user}`;
      expect(/Markdown|结构|代码块/.test(text), preset.id).toBe(true);
    }
  });
});

describe('golden：知识库类关键要素', () => {
  it('qa_answer v2 要求依据本轮证据，历史只用于理解指代', () => {
    expect(registry.get('qa_answer')?.version).toBe(2);
    const messages = registry.buildMessages('qa_answer', {
      evidence: '[1] 笔记甲提到 X\n[2] 笔记乙提到 Y',
      question: 'X 是什么？',
    });
    const system = messages[0]!.content;
    expect(system).toContain('只根据提供的证据');
    expect(system).toContain('[编号]');
    expect(system).toContain('历史只用于理解指代');
    expect(system).toContain('本轮引用只使用本轮证据的编号');
    expect(system).toContain('不能当作事实来源');
    // 固定措辞必须与常量一致：界面靠它识别「没找到」状态。
    expect(system).toContain(NO_EVIDENCE);
    expect(messages[1]!.content).toContain('X 是什么？');
  });

  it('ask_rewrite 只要求输出一行独立的问题', () => {
    const messages = registry.buildMessages('ask_rewrite', { question: '那它呢？' });
    expect(messages[0]?.content).toContain('独立问题');
    expect(messages[0]?.content).toContain('只输出一行');
    expect(messages[1]?.content).toContain('那它呢？');
  });

  it('judge_evidence 提到 bridge 角色（多跳的关键）', () => {
    const messages = registry.buildMessages('judge_evidence', {
      question: '问题',
      context: '已选',
      missing: '缺口',
      candidates: '候选',
    });
    const system = messages[0]!.content;
    expect(system).toContain('bridge');
    // 这条是 sag2zh 的教训：单候选判定会把桥接段判成 0 分。
    expect(system).toContain('不要因为「看起来冗余」就给 0');
    // schema 提示要拼进 system。
    expect(system).toContain('sufficient');
    expect(system).toContain('输出必须是合法 JSON');
  });

  it('结构化预设的 schema 在 system 而不是 user', () => {
    // 混进 user 会让模型误以为「输出格式」是任务的一部分。
    const messages = registry.buildMessages('tag_suggest', {
      existing: '#a #b',
      title: '标题',
      note: '内容',
    });
    expect(messages[0]!.role).toBe('system');
    expect(messages[0]!.content).toContain('JSON');
    expect(messages[1]!.content).not.toContain('输出必须是合法 JSON');
  });

  it('inbox_route 要求 target 必须在给定目录内', () => {
    const messages = registry.buildMessages('inbox_route', {
      folders: '工作/项目',
      tags: '#a',
      entries: '- 一条想法',
    });
    expect(messages[0]!.content).toContain('必须是给出的目录之一');
  });
});

describe('golden：写作类', () => {
  it('周报是三段式且要求可验收', () => {
    const messages = registry.buildMessages('writing-weekly', { note: '做了 A、B' });
    const text = messages.map((message) => message.content).join('\n');
    expect(text).toContain('本周完成');
    expect(text).toContain('问题与风险');
    expect(text).toContain('下周计划');
    expect(text).toContain('可验收');
  });

  it('所有写作类都禁止编造数据', () => {
    for (const preset of registry.byGroup('writing')) {
      expect(preset.system, preset.id).toContain('不要编造');
    }
  });
});

describe('自定义预设', () => {
  const custom = {
    id: 'my-polish',
    label: '我的润色',
    user: '请改写：{{selection}}',
    system: '你是编辑',
    variables: ['selection'],
  };

  it('可以保存并取回', () => {
    const own = new PromptRegistry();
    const saved = own.saveCustom(custom);
    expect(saved.version).toBe(1);
    expect(own.get('my-polish')?.label).toBe('我的润色');
  });

  it('更新同一预设时版本号递增且不受配额限制', () => {
    const own = new PromptRegistry();
    own.saveCustom(custom);
    // 有 3 个时也要能改已存在的那个，否则改一个字就被拦。
    own.saveCustom({ ...custom, id: 'a' });
    own.saveCustom({ ...custom, id: 'b' });
    const updated = own.saveCustom({ ...custom, user: '请修改：{{selection}}' });
    expect(updated.version).toBe(2);
  });

  it('超过免费配额被拒绝', () => {
    const own = new PromptRegistry();
    for (let index = 0; index < FREE_CUSTOM_LIMIT; index += 1) {
      own.saveCustom({ ...custom, id: `c${index}` }, { limit: FREE_CUSTOM_LIMIT });
    }
    expect(() =>
      own.saveCustom({ ...custom, id: 'overflow' }, { limit: FREE_CUSTOM_LIMIT }),
    ).toThrow('最多保存');
  });

  it('不能覆盖内置预设', () => {
    const own = new PromptRegistry();
    expect(() => own.saveCustom({ ...custom, id: 'polish' })).toThrow('不能覆盖');
  });

  it('不能删除内置预设', () => {
    const own = new PromptRegistry();
    expect(() => own.removeCustom('polish')).toThrow('不能删除');
  });

  it('模板用了未声明的变量会被拒绝', () => {
    const own = new PromptRegistry();
    expect(() => own.saveCustom({ ...custom, user: '{{note}}' })).toThrow();
  });

  it('system 里的变量同样要校验', () => {
    const own = new PromptRegistry();
    expect(() => own.saveCustom({ ...custom, system: '处理 {{未知}}' })).toThrow();
  });

  it('可以删除自定义预设', () => {
    const own = new PromptRegistry();
    own.saveCustom(custom);
    expect(own.removeCustom('my-polish')).toBe(true);
    expect(own.get('my-polish')).toBeUndefined();
  });
});

describe('查找', () => {
  it('不存在的 id 会抛错', () => {
    expect(() => registry.buildMessages('nope', {})).toThrow('没有这个 Prompt 预设');
  });

  it('variablesOf 返回声明列表', () => {
    expect(registry.variablesOf('translate')).toEqual(['selection', 'target']);
  });

  it('isBuiltin 区分内置与自定义', () => {
    expect(registry.isBuiltin('polish')).toBe(true);
    expect(registry.isBuiltin('nope')).toBe(false);
  });

  it('byPurpose 按档位筛选', () => {
    const judge = registry.byPurpose('judge');
    expect(judge.map((preset) => preset.id)).toEqual(['judge_evidence']);
  });
});

describe('requiresSelection 元数据', () => {
  it('需要选中的预设都标了 requiresSelection', () => {
    const needsSelection: PromptPreset['id'][] = [
      'polish',
      'expand',
      'shorten',
      'fix',
      'translate',
      'explain',
    ];
    for (const id of needsSelection) {
      expect(registry.get(id)?.requiresSelection, id).toBe(true);
    }
  });

  it('不需要选中的预设没有标记', () => {
    for (const id of ['summarize', 'continue', 'complete', 'qa_answer']) {
      expect(registry.get(id)?.requiresSelection ?? false, id).toBe(false);
    }
  });
});
