/**
 * 结构化输出的宽松解析（AI-03）。
 *
 * 这些反例全部来自真实模型的输出习惯：
 * 加 rename 围栏、加开场白、JSON 后面补一段解释、正文里出现 `}`。
 * 直接 `JSON.parse` 的失败率高到不可用，这个模块就是为了把它们吃下来。
 */

import { describe, expect, it } from 'vitest';

import {
  KNOWLEDGE_PRESETS,
  JsonOutputError,
  checkShape,
  extractJson,
  parseJsonOutput,
} from '../src/index';

describe('extractJson', () => {
  it('纯 JSON 原样切出', () => {
    expect(extractJson('{"a":1}')).toBe('{"a":1}');
  });

  it('剥掉 markdown 代码围栏', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('剥掉前置说明', () => {
    // 最常见的形态：模型先来一句「好的，结果如下：」。
    expect(extractJson('好的，结果如下：\n{"a":1}')).toBe('{"a":1}');
  });

  it('剥掉后置解释', () => {
    expect(extractJson('{"a":1}\n以上就是结果，希望有帮助。')).toBe('{"a":1}');
  });

  it('字符串里的 } 不影响配对', () => {
    // 引用代码片段时正文里会有 `}`，不跳过字符串就会切错位置。
    expect(extractJson('{"code":"function f() { return 1 }"}')).toBe(
      '{"code":"function f() { return 1 }"}',
    );
  });

  it('转义引号不影响配对', () => {
    expect(extractJson('{"text":"他说：\\"你好\\""}')).toBe('{"text":"他说：\\"你好\\""}');
  });

  it('嵌套对象正确配对', () => {
    const json = '{"a":{"b":{"c":1}},"d":2}';
    expect(extractJson(json)).toBe(json);
  });

  it('数组也能切出', () => {
    expect(extractJson('结果：[1,2,3]')).toBe('[1,2,3]');
  });

  it('没有 JSON 时返回 null', () => {
    expect(extractJson('没有 JSON')).toBeNull();
  });

  it('不完整的 JSON 返回 null（而不是切出半截）', () => {
    // 切出半截再 JSON.parse 会给出含糊的语法错误，不如直接说「没输出 JSON」。
    expect(extractJson('{"a":1')).toBeNull();
  });
});

describe('parseJsonOutput', () => {
  it('解析成功', () => {
    expect(parseJsonOutput('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('失败时带原文（便于上层重试或展示）', () => {
    try {
      parseJsonOutput('完全不是 JSON');
      expect.unreachable('应当抛错');
    } catch (error) {
      expect(error).toBeInstanceOf(JsonOutputError);
      expect((error as JsonOutputError).raw).toBe('完全不是 JSON');
    }
  });

  it('语法错误时也带原文', () => {
    try {
      parseJsonOutput('{"a": }');
      expect.unreachable('应当抛错');
    } catch (error) {
      expect((error as JsonOutputError).message).toContain('解析失败');
    }
  });
});

describe('checkShape', () => {
  /** 用真实的 judge schema 测：这是最关键的结构化输出。 */
  const judgeSchema = KNOWLEDGE_PRESETS.find(
    (preset) => preset.id === 'judge_evidence',
  )!.outputSchema!;

  it('合法输出通过', () => {
    const value = {
      items: [
        { id: 1, score: 0.9, role: 'answer' },
        { id: 2, score: 0.4, role: 'bridge' },
      ],
      sufficient: false,
      missing: '还缺 A 的定义',
    };
    expect(checkShape(value, judgeSchema)).toEqual([]);
  });

  it('缺必需字段被指出', () => {
    const problems = checkShape({ items: [] }, judgeSchema);
    expect(problems.join()).toContain('sufficient');
  });

  it('枚举值非法被指出', () => {
    const problems = checkShape(
      { items: [{ id: 1, score: 0.5, role: 'useful' }], sufficient: true },
      judgeSchema,
    );
    expect(problems.join()).toContain('不在 answer/bridge/irrelevant 中');
  });

  it('类型不对被指出', () => {
    const problems = checkShape({ items: 'not-array', sufficient: true }, judgeSchema);
    expect(problems.join()).toContain('期望数组');
  });

  it('数组元素缺失字段被指出，并给出索引', () => {
    const problems = checkShape({ items: [{ id: 1, score: 0.5 }], sufficient: true }, judgeSchema);
    expect(problems.join()).toContain('items[0]');
    expect(problems.join()).toContain('role');
  });

  it('顶层不是对象直接失败', () => {
    expect(checkShape([1, 2], judgeSchema)[0]).toContain('期望对象');
    expect(checkShape(null, judgeSchema)[0]).toContain('期望对象');
  });

  it('多余字段被接受（模型常带解释性字段）', () => {
    // 严格拒绝会让「基本能用」的结果也被扔掉。
    const value = {
      items: [{ id: 1, score: 1, role: 'answer', reason: '模型自己加的理由' }],
      sufficient: true,
      extra: '多余',
    };
    expect(checkShape(value, judgeSchema)).toEqual([]);
  });
});

describe('端到端：判定输出的完整链路', () => {
  it('从带围栏的模型输出一路走到可用的结构检查', () => {
    // 模拟模型真实返回：围栏 + 前后废话 + 数字是字符串。
    const raw = `好的，判定结果如下：

\`\`\`json
{"items":[{"id":1,"score":0.95,"role":"answer"},{"id":2,"score":0.3,"role":"bridge"}],"sufficient":false,"missing":"下一跳"}
\`\`\`

以上，bridge 段落建议继续扩展。`;

    const parsed = parseJsonOutput(raw);
    const judgeSchema = KNOWLEDGE_PRESETS.find(
      (preset) => preset.id === 'judge_evidence',
    )!.outputSchema!;
    expect(checkShape(parsed, judgeSchema)).toEqual([]);
    expect((parsed as { items: { role: string }[] }).items[1]!.role).toBe('bridge');
  });
});
