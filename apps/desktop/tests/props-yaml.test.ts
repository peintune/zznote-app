/**
 * 属性面板的 YAML 单行编辑（ED-05）。
 *
 * 这是本卡唯一会**改写用户文件**的纯逻辑，所以逐条断言：
 * 删除、追加、替换多行结构、逗号数组、正则字符字段名、CRLF。
 */

import { describe, expect, it } from 'vitest';

import {
  formatValue,
  replaceYamlField,
  splitFrontmatter,
} from '../src/renderer/components/props-yaml';

describe('replaceYamlField', () => {
  it('替换已有字段的值', () => {
    expect(replaceYamlField('title: 旧\ntags: [a]', 'title', '新')).toBe('title: "新"\ntags: [a]');
  });

  it('字段不存在时追加到末尾', () => {
    const out = replaceYamlField('title: 甲\n', 'author', '乙');
    expect(out).toBe('title: 甲\nauthor: "乙"\n');
  });

  it('空值 = 删除字段', () => {
    expect(replaceYamlField('title: 甲\nauthor: 乙\n', 'author', '  ')).toBe('title: 甲\n');
  });

  it('删除字段时一并删掉它的缩进续行', () => {
    const yaml = 'title: 甲\naddress:\n  city: 北京\n  zip: 100000\ntags: [a]\n';
    expect(replaceYamlField(yaml, 'address', '')).toBe('title: 甲\ntags: [a]\n');
  });

  it('替换时清掉旧的多行结构，避免留下孤立缩进', () => {
    const yaml = 'address:\n  city: 北京\ntags: [a]\n';
    expect(replaceYamlField(yaml, 'address', '北京')).toBe('address: "北京"\ntags: [a]\n');
  });

  it('逗号分隔变数组（中英文逗号都认）', () => {
    expect(replaceYamlField('', 'tags', 'a, b，c')).toBe('tags: ["a", "b", "c"]\n');
  });

  it('字段名里的正则字符被正确转义', () => {
    // 字段名 `a.b` 若不转义，`.` 会匹配任意字符。
    const yaml = 'axb: 1\na.b: 2\n';
    expect(replaceYamlField(yaml, 'a.b', '3')).toBe('axb: 1\na.b: "3"\n');
  });

  it('不会误改「前缀相同但不同名」的字段', () => {
    const yaml = 'title-cn: 中文标题\ntitle: main\n';
    expect(replaceYamlField(yaml, 'title', '新的')).toBe('title-cn: 中文标题\ntitle: "新的"\n');
  });

  it('保持 CRLF 风格', () => {
    const out = replaceYamlField('title: 甲\r\n', 'author', '乙');
    expect(out.includes('\r\n')).toBe(true);
  });

  it('空字段名直接原样返回（不改文件）', () => {
    expect(replaceYamlField('title: 甲', '  ', 'x')).toBe('title: 甲');
  });

  it('值是布尔/数字字面量时仍按字符串引号包裹', () => {
    // 属性面板是文本输入框：用户输 `007` 期待字符串，不是数字 7。
    expect(formatValue('007')).toBe('"007"');
    expect(formatValue('true')).toBe('"true"');
  });
});

describe('splitFrontmatter', () => {
  it('切出 YAML 与正文', () => {
    const result = splitFrontmatter('---\ntitle: 甲\n---\n正文');
    expect(result.yamlText).toBe('title: 甲\n');
    expect(result.body).toBe('正文');
  });

  it('没有 frontmatter 时 yamlText 为空、body 是全文', () => {
    const result = splitFrontmatter('# 标题\n正文');
    expect(result.yamlText).toBe('');
    expect(result.body).toBe('# 标题\n正文');
  });

  it('支持 ... 作为结束符', () => {
    const result = splitFrontmatter('---\na: 1\n...\n正文');
    expect(result.yamlText).toBe('a: 1\n');
    expect(result.body).toBe('正文');
  });

  it('BOM 不影响识别', () => {
    const result = splitFrontmatter('\uFEFF---\na: 1\n---\n正文');
    expect(result.yamlText).toBe('a: 1\n');
  });

  it('缺少结束符时整篇当正文（不误切）', () => {
    const result = splitFrontmatter('---\na: 1\n没有结束');
    expect(result.yamlText).toBe('');
    expect(result.body).toBe('---\na: 1\n没有结束');
  });
});
