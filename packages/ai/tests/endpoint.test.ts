/**
 * 地址规范化与 thinking 开关（AI-01）。
 *
 * 地址校验是**第一道安全边界**：用户填的地址会附带 Key 去请求。
 * 这里的反例用例都是真实存在的「看起来安全其实不安全」的输入。
 */

import { describe, expect, it } from 'vitest';

import { EndpointError, resolveEndpoint, thinkingParameters, thinkingSnapshot } from '../src/index';

describe('resolveEndpoint 补全规则', () => {
  it('基础地址补 /v1/chat/completions', () => {
    expect(resolveEndpoint('https://api.example.com')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(resolveEndpoint('https://api.example.com/')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('填到 /v1 为止也能补全', () => {
    expect(resolveEndpoint('https://api.example.com/v1')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('少打一个 s 会自动纠正', () => {
    // 这是最常见的手输错误：给了 404 用户也不知道哪错了。
    expect(resolveEndpoint('https://api.example.com/v1/chat/completion')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('完整端点原样返回', () => {
    expect(resolveEndpoint('https://api.example.com/v1/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('保留自建网关的路径前缀', () => {
    expect(resolveEndpoint('https://gw.example.com/team-a/v1')).toBe(
      'https://gw.example.com/team-a/v1/chat/completions',
    );
  });

  it('本机地址允许 http（Ollama / LM Studio）', () => {
    expect(resolveEndpoint('http://localhost:11434/v1')).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
    expect(resolveEndpoint('http://127.0.0.1:1234')).toBe(
      'http://127.0.0.1:1234/v1/chat/completions',
    );
  });
});

describe('resolveEndpoint 拒绝的输入', () => {
  const rejected: { name: string; input: string }[] = [
    { name: '非本机的 http', input: 'http://api.example.com/v1' },
    { name: '非 URL', input: '随便一段话' },
    { name: '带账号', input: 'https://user:pass@api.example.com' },
    { name: '带查询参数', input: 'https://api.example.com/v1?key=sk-xxx' },
    { name: '带片段', input: 'https://api.example.com/v1#frag' },
  ];

  for (const item of rejected) {
    it(item.name, () => {
      expect(() => resolveEndpoint(item.input)).toThrow(EndpointError);
    });
  }

  it('伪装成注释的账号注入也拦住', () => {
    // 有些网关会把 `#` 后面的当注释，但 Key 已经发出去了。
    expect(() => resolveEndpoint('https://evil.example.com/#@real.example.com')).toThrow();
  });
});

describe('thinking 开关只对认识的模型生效', () => {
  it('DeepSeek 系关闭 thinking', () => {
    expect(thinkingParameters('deepseek-flash')).toEqual({ thinking: { type: 'disabled' } });
    expect(thinkingParameters('deepseek-v4-pro')).toEqual({ thinking: { type: 'disabled' } });
  });

  it('Qwen3.8 Max 用 enable_thinking', () => {
    expect(thinkingParameters('qwen3.8-max')).toEqual({ enable_thinking: false });
    expect(thinkingParameters('qwen3.8-max-preview')).toEqual({ enable_thinking: false });
  });

  it('不认识的模型不注入任何字段', () => {
    // 给别的厂商发不认识的字段，轻则忽略重则 400。
    expect(thinkingParameters('gpt-4o')).toEqual({});
    expect(thinkingParameters('qwen2.5-72b')).toEqual({});
    expect(thinkingParameters('')).toEqual({});
  });

  it('snapshot 只在真的关闭时给出 thinkingMode', () => {
    expect(thinkingSnapshot('deepseek-flash')).toEqual({ thinkingMode: 'disabled' });
    expect(thinkingSnapshot('gpt-4o')).toEqual({});
  });
});
