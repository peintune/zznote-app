import { describe, expect, it } from 'vitest';

import { SECRET_PATTERNS } from '../scripts/secret-patterns.mjs';

// 样本全部由拼接构造：仓库里不会出现任何完整凭据形态的文本。
const samples = {
  私钥文件头: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  'GitHub token': 'gh' + 'p_' + 'a'.repeat(36),
  'GitHub fine-grained token': 'github' + '_pat_' + 'b'.repeat(60),
  'OpenAI 风格 Key': 'sk-' + 'c'.repeat(40),
  'Slack token': 'xox' + 'b-' + 'd'.repeat(12),
  'AWS access key': 'AKIA' + 'E'.repeat(16),
  'npm token': 'npm' + '_' + 'f'.repeat(36),
  私有源凭据: '_auth' + 'Token=abc',
  硬编码凭据赋值: 'token' + ': "' + 'g'.repeat(24) + '"',
};

describe('内置密钥扫描规则', () => {
  it('每条规则都有构造样本', () => {
    expect(Object.keys(samples).sort()).toEqual(SECRET_PATTERNS.map((p) => p.name).sort());
  });

  for (const pattern of SECRET_PATTERNS) {
    it(`${pattern.name} 能命中构造样本`, () => {
      expect(pattern.re.test(samples[pattern.name])).toBe(true);
    });
  }

  it('不会误报普通源码文本', () => {
    const harmless = "export const PACKAGE_NAME = '@zznote/core' as const;";
    expect(SECRET_PATTERNS.some((pattern) => pattern.re.test(harmless))).toBe(false);
  });
});
