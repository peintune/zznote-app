/**
 * Prompt 模板渲染（AI-03）。
 *
 * 与笔记模板（`@zznote/core`）的关键差异在这里钉住：
 * **未知变量必须报错**，不能像笔记模板那样原样保留。
 * 原样保留在笔记里是「用户能看见拼错的名字」，在 Prompt 里则是「把拼错的变量发给模型」。
 */

import { describe, expect, it } from 'vitest';

import {
  PromptTemplateError,
  renderPrompt,
  templateVariables,
  validateTemplate,
} from '../src/index';

describe('变量识别', () => {
  it('识别中文变量名', () => {
    expect(templateVariables('{{选中内容}} 和 {{标题}}')).toEqual(['选中内容', '标题']);
  });

  it('允许内部空格', () => {
    expect(templateVariables('{{ selection }}')).toEqual(['selection']);
  });

  it('去重且保留首次出现顺序', () => {
    expect(templateVariables('{{b}} {{a}} {{b}}')).toEqual(['b', 'a']);
  });

  it('JSON 示例里的花括号不算变量', () => {
    // 模板里常带 JSON 示例，`{"path": "a.md"}` 不能被当成变量。
    const template = '输出 {"path": "a.md"}，可选 {{note}}';
    expect(templateVariables(template)).toEqual(['note']);
  });

  it('不成对的 {{ 不算变量', () => {
    expect(templateVariables('{{未闭合')).toEqual([]);
  });
});

describe('渲染', () => {
  it('替换全部变量', () => {
    expect(renderPrompt('把 {{a}} 改成 {{b}}', { a: 'A', b: 'B' })).toBe('把 A 改成 B');
  });

  it('缺变量时抛错而不是留空', () => {
    // 留空会让模型以为「用户没提要求」，产出一段看似合理但完全不搭的回答。
    expect(() => renderPrompt('{{a}} {{b}}', { a: 'A' })).toThrow(PromptTemplateError);
    expect(() => renderPrompt('{{a}} {{b}}', { a: 'A' })).toThrow('b');
  });

  it('一次列出所有缺失变量', () => {
    try {
      renderPrompt('{{a}} {{b}} {{c}}', {});
    } catch (error) {
      expect((error as Error).message).toContain('a、b、c');
    }
  });

  it('值里的 {{}} 不被二次渲染', () => {
    // 用户帖子里可能真的有 `{{code}}`，二次渲染会把它吃掉。
    expect(renderPrompt('{{note}}', { note: '示例 {{x}} 写法' })).toBe('示例 {{x}} 写法');
  });

  it('多行模板保持原样', () => {
    const template = '第一行 {{a}}\n\n第三行';
    expect(renderPrompt(template, { a: 'X' })).toBe('第一行 X\n\n第三行');
  });
});

describe('自定义模板校验', () => {
  const allowed = ['selection', 'note', 'title'];

  it('合法模板通过并给出变量', () => {
    const result = validateTemplate('{{selection}} 与 {{note}}', allowed);
    expect(result.ok).toBe(true);
    expect(result.ok && result.variables).toEqual(['selection', 'note']);
  });

  it('不支持的变量被拒绝并列出可用项', () => {
    const result = validateTemplate('{{selecton}}', allowed);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems[0]).toContain('可用');
  });

  it('空模板被拒绝', () => {
    expect(validateTemplate('   ', allowed).ok).toBe(false);
  });

  it('未闭合的 {{ 被拒绝', () => {
    const result = validateTemplate('请处理 {{note', allowed);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems.join()).toContain('未闭合');
  });

  it('超长模板被拒绝', () => {
    expect(validateTemplate('x'.repeat(20_001), allowed).ok).toBe(false);
  });
});
