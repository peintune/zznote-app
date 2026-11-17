/**
 * 编辑器内 AI（AI-04）。
 *
 * 三块的核心风险各不相同：
 * - diff：改动的呈现是否让用户**看得出**模型动了哪里；
 * - completion：模型返回的垃圾是否会被显示（重复、带前缀、过长）；
 * - controller：并发与取消是否会出现「旧结果覆盖新状态」。
 */

import { describe, expect, it } from 'vitest';

import {
  EditorAi,
  cleanCompletion,
  clipContext,
  describeEditorError,
  diffText,
  validateCompletion,
  type EditorAiState,
} from '../src/index';

describe('diffText', () => {
  it('无改动时 changed=false', () => {
    const result = diffText('原文', '原文');
    expect(result.changed).toBe(false);
    expect(result.segments).toEqual([{ type: 'equal', text: '原文' }]);
  });

  it('局部替换只标改动部分（不整段标红）', () => {
    const result = diffText('这个方法很好用', '这个方法非常好用');
    // 共同前后缀被裁掉，中间只标一个「非常」。
    expect(result.changed).toBe(true);
    expect(result.added).toBe(2);
    expect(result.segments.some((s) => s.type === 'insert' && s.text.includes('非常'))).toBe(true);
    expect(result.segments.some((s) => s.type === 'equal' && s.text.includes('这个方法'))).toBe(
      true,
    );
  });

  it('词级对齐：换词时分别标删除与新增', () => {
    const result = diffText('他很高兴', '他非常开心');
    expect(result.segments.some((s) => s.type === 'delete')).toBe(true);
    expect(result.segments.some((s) => s.type === 'insert')).toBe(true);
  });

  it('纯新增', () => {
    const result = diffText('前半句', '前半句后面加了一段');
    expect(result.removed).toBe(0);
    expect(result.added).toBeGreaterThan(0);
  });

  it('纯删除', () => {
    const result = diffText('这句话有冗余的内容', '这句话有内容');
    expect(result.removed).toBeGreaterThan(0);
  });

  it('完全替换', () => {
    const result = diffText('完全不同的甲', '彻底相反的乙');
    expect(result.changed).toBe(true);
    expect(result.segments.some((s) => s.type === 'delete')).toBe(true);
    expect(result.segments.some((s) => s.type === 'insert')).toBe(true);
  });

  it('片段拼回去等于 before（delete 与 equal 合并）', () => {
    const before = '原始的一段文字，需要润色处理。';
    const after = '原始的一段话，需要精心润色。';
    const result = diffText(before, after);
    const reconstructed = result.segments
      .filter((segment) => segment.type !== 'insert')
      .map((segment) => segment.text)
      .join('');
    expect(reconstructed).toBe(before);
  });

  it('equal + insert 拼起来等于 after（改动是「插入」视角时）', () => {
    // `甲甲甲` → `甲乙甲`：中间插了一个「乙」，equal 与 insert 拼起来应还原 after。
    const result = diffText('甲甲甲', '甲乙甲');
    const afterView = result.segments
      .filter((segment) => segment.type !== 'delete')
      .map((segment) => segment.text)
      .join('');
    expect(afterView).toBe('甲乙甲');
  });

  it('相邻同类片段被合并（不会出现一堆单字 delete）', () => {
    const result = diffText('你好世界', '再见');
    const deletes = result.segments.filter((segment) => segment.type === 'delete');
    // 四个字应该合成一段，而不是四段。
    expect(deletes).toHaveLength(1);
  });

  it('超长文本走整段替换（不做 O(n·m) 对齐）', () => {
    const before = '甲'.repeat(1500);
    const after = '乙'.repeat(1500);
    const result = diffText(before, after);
    expect(result.changed).toBe(true);
    // 性能优先：不逐字对齐。
    expect(result.segments.filter((s) => s.type === 'delete')).toHaveLength(1);
  });

  it('emoji 不会被切坏', () => {
    const result = diffText('开头😀结尾', '开头😀结尾');
    expect(result.changed).toBe(false);
    expect(result.segments[0]!.text).toBe('开头😀结尾');
  });
});

describe('clipContext', () => {
  it('未超限时原样返回', () => {
    const result = clipContext('前面', '后面');
    expect(result).toEqual({ before: '前面', after: '后面', truncated: false });
  });

  it('超限时按字符裁剪（不按 UTF-16）', () => {
    const before = '字'.repeat(3000);
    const result = clipContext(before, '');
    expect(Array.from(result.before).length).toBeLessThanOrEqual(2000);
    expect(result.truncated).toBe(true);
  });

  it('裁剪结果仍是原文的连续子串（不会从半个字中间切）', () => {
    const before = `${'无关内容。'.repeat(300)}真实开头。后面内容`;
    const result = clipContext(before, '');
    // 对齐到边界后，结果必须是原文里真实存在的一段。
    expect(before.includes(result.before)).toBe(true);
    expect(Array.from(result.before).length).toBeLessThanOrEqual(2000);
  });

  it('后续文本截断到 500 字', () => {
    const result = clipContext('', '后'.repeat(1000));
    expect(Array.from(result.after).length).toBeLessThanOrEqual(500);
  });

  it('自定义上限', () => {
    const result = clipContext('abcdefghij', 'klmnop', { before: 5, after: 3 });
    expect(Array.from(result.before).length).toBeLessThanOrEqual(5);
    expect(Array.from(result.after).length).toBeLessThanOrEqual(3);
  });
});

describe('validateCompletion', () => {
  const context = '这是一段已经很长的上下文，用户正在写关于缓存策略的内容。';

  it('正常补全通过', () => {
    expect(validateCompletion('LRU 是最常用的淘汰算法。', context)).toBe(
      'LRU 是最常用的淘汰算法。',
    );
  });

  it('空结果返回 null', () => {
    expect(validateCompletion('', context)).toBeNull();
    expect(validateCompletion('   ', context)).toBeNull();
  });

  it('复述上下文时返回 null', () => {
    // 模型把上下文重抄了一遍：直接显示会变成明显重复。
    expect(validateCompletion('缓存策略的内容。', context)).toBeNull();
  });

  it('带解释前缀时剥掉', () => {
    expect(validateCompletion('以下是补全：LRU 是最常用的。', context)).toBe('LRU 是最常用的。');
  });

  it('代码围栏被剥掉', () => {
    expect(validateCompletion('```\nLRU 是常用的。\n```', context)).toBe('LRU 是常用的。');
  });

  it('成对引号被剥掉', () => {
    expect(validateCompletion('「LRU 是常用的。」', context)).toBe('LRU 是常用的。');
  });

  it('超过 3 句返回 null（Tab 补全不是写整篇）', () => {
    expect(validateCompletion('第一句。第二句。第三句。第四句。', context)).toBeNull();
  });

  it('超过 200 字返回 null', () => {
    expect(validateCompletion('字'.repeat(201), context)).toBeNull();
  });
});

describe('cleanCompletion', () => {
  it('多个前缀只剥第一个', () => {
    expect(cleanCompletion('补全：以下内容')).toBe('以下内容');
  });

  it('不成对引号不剥（可能属于正文）', () => {
    expect(cleanCompletion('"这是正文开头的引号')).toBe('"这是正文开头的引号');
  });
});

describe('EditorAi 状态机', () => {
  /** 可控的生成器。 */
  function controlled() {
    const resolvers: ((value: string) => void)[] = [];
    const rejects: ((error: Error) => void)[] = [];
    return {
      run: () =>
        new Promise<string>((resolve, reject) => {
          resolvers.push(resolve);
          rejects.push(reject);
        }),
      resolve: (value: string) => resolvers.shift()?.(value),
      reject: (error: Error) => rejects.shift()?.(error),
    };
  }

  it('初始为 idle', () => {
    const ai = new EditorAi({ run: async () => 'x' });
    expect(ai.current()).toEqual({ status: 'idle' });
  });

  it('空选中直接失败（不发起请求）', async () => {
    let called = false;
    const ai = new EditorAi({
      run: async () => {
        called = true;
        return 'x';
      },
    });
    await ai.start('polish', '   ');
    expect(called).toBe(false);
    expect(ai.current().status).toBe('failed');
  });

  it('成功后进入 preview 并带 diff', async () => {
    const ai = new EditorAi({ run: async () => '更好的文字' });
    await ai.start('polish', '好的文字');
    const state = ai.current();
    expect(state.status).toBe('preview');
    expect(state.status === 'preview' && state.diff.changed).toBe(true);
  });

  it('模型无改动时进入 failed 而不是弹空预览', async () => {
    const ai = new EditorAi({ run: async () => '原文' });
    await ai.start('polish', '原文');
    const state = ai.current();
    expect(state.status).toBe('failed');
    expect(state.status === 'failed' && state.reason).toContain('没有给出改动');
  });

  it('accept 返回结果文本并回到 idle', async () => {
    const ai = new EditorAi({ run: async () => '新文本' });
    await ai.start('polish', '旧文本');
    expect(ai.accept()).toEqual({ type: 'accepted', text: '新文本' });
    expect(ai.current()).toEqual({ status: 'idle' });
  });

  it('reject 回到 idle', async () => {
    const ai = new EditorAi({ run: async () => '新文本' });
    await ai.start('polish', '旧文本');
    expect(ai.reject()).toEqual({ type: 'rejected' });
    expect(ai.current()).toEqual({ status: 'idle' });
  });

  it('非 preview 状态下 accept/reject 是空操作', () => {
    const ai = new EditorAi({ run: async () => 'x' });
    expect(ai.accept()).toEqual({ type: 'rejected' });
    expect(ai.reject()).toEqual({ type: 'rejected' });
  });

  it('cancel 中断请求并回到 idle', async () => {
    const fake = controlled();
    const ai = new EditorAi({ run: fake.run });
    const pending = ai.start('polish', '原文');
    expect(ai.current().status).toBe('running');

    ai.cancel();
    expect(ai.current()).toEqual({ status: 'idle' });
    fake.resolve('迟到的结果');
    await pending;
    // 取消后的迟到结果不该改变状态。
    expect(ai.current()).toEqual({ status: 'idle' });
  });

  it('连续两次 start：旧响应被丢弃', async () => {
    const fake = controlled();
    const ai = new EditorAi({ run: fake.run });

    const first = ai.start('polish', '第一次');
    const second = ai.start('expand', '第二次');

    // 第一个请求的响应晚到。
    fake.resolve('第一次的结果');
    await first;
    fake.resolve('第二次的结果');
    await second;

    const state = ai.current();
    // 必须是第二次的结果，不能被第一次覆盖。
    expect(state.status).toBe('preview');
    expect(state.status === 'preview' && state.preset).toBe('expand');
    expect(state.status === 'preview' && state.result).toBe('第二次的结果');
  });

  it('重新生成使用同一预设与选中文字', async () => {
    const seen: { preset: string; selection: string }[] = [];
    const ai = new EditorAi({
      run: async (input) => {
        seen.push({ preset: input.preset, selection: input.selection });
        return seen.length === 1 ? '第一版' : '第二版';
      },
    });

    await ai.start('polish', '原文');
    await ai.regenerate();
    expect(seen).toEqual([
      { preset: 'polish', selection: '原文' },
      { preset: 'polish', selection: '原文' },
    ]);
    expect(ai.current().status === 'preview' && ai.current()).toMatchObject({ result: '第二版' });
  });

  it('onChange 在每次状态变化时触发', async () => {
    const states: EditorAiState['status'][] = [];
    const ai = new EditorAi({
      run: async () => '新文本',
      onChange: (state) => states.push(state.status),
    });
    await ai.start('polish', '旧文本');
    ai.accept();
    expect(states).toEqual(['running', 'preview', 'idle']);
  });

  it('生成抛错时进入 failed 并给人话原因', async () => {
    const ai = new EditorAi({
      run: async () => {
        throw new Error('AI 额度不足');
      },
    });
    await ai.start('polish', '原文');
    const state = ai.current();
    expect(state.status).toBe('failed');
    expect(state.status === 'failed' && state.reason).toContain('额度不足');
  });
});

describe('describeEditorError', () => {
  it('区分额度、网络、上下文、密钥、模型', () => {
    expect(describeEditorError(new Error('额度不足'))).toContain('额度不足');
    expect(describeEditorError(new Error('network error'))).toContain('网络');
    expect(describeEditorError(new Error('上下文过长'))).toContain('太长');
    expect(describeEditorError(new Error('401'))).toContain('密钥');
    expect(describeEditorError(new Error('模型不存在'))).toContain('模型');
  });

  it('未知错误保留原始 message', () => {
    expect(describeEditorError(new Error('奇怪的错误'))).toBe('奇怪的错误');
  });

  it('空错误给兜底文案', () => {
    expect(describeEditorError(new Error(''))).toContain('请稍后重试');
  });
});
