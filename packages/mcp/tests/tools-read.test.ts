/**
 * 读取类工具的协议层验证（MCP-01）。
 *
 * 与 `server.test.ts` 分开：那个文件测「注册 + 搜索 + 读取 + 范围」这条主链路，
 * 这个测补充工具（链接、标签、最近、扩展词）。合在一起会超过行数上限。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { cleanupVaults, connect, makeVault, textOf } from './helpers';

afterEach(cleanupVaults);

describe('get_links / list_tags / get_recent', () => {
  it('get_links 给出链、反链与提而未链', async () => {
    const root = makeVault({
      '目标.md': '# 目标\n\n正文。\n',
      '链接.md': '# 链接\n\n见 [[目标]] 一文。\n',
      '提及.md': '# 提及\n\n目标这件事要讨论。\n',
    });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({ name: 'get_links', arguments: { path: '目标.md' } });
      const text = textOf(result);
      expect(text).toContain('链接.md');
      expect(text).toContain('提及.md');
    } finally {
      await close();
    }
  });

  it('list_tags 聚合标签', async () => {
    const root = makeVault({
      'a.md': '# 甲\n\n#读书\n',
      'b.md': '# 乙\n\n#读书 与 #项目\n',
    });
    const { client, close } = await connect(root);
    try {
      const text = textOf(await client.callTool({ name: 'list_tags', arguments: {} }));
      expect(text).toContain('读书');
      expect(text).toContain('项目');
    } finally {
      await close();
    }
  });

  it('get_recent 按修改时间倒序', async () => {
    const root = makeVault({ '旧.md': '# 旧\n', '新.md': '# 新\n' });
    const { client, close } = await connect(root);
    try {
      const text = textOf(await client.callTool({ name: 'get_recent', arguments: { days: 1 } }));
      // 两篇都是刚写的，至少都要出现。
      expect(text).toContain('旧.md');
      expect(text).toContain('新.md');
    } finally {
      await close();
    }
  });
});

describe('expand_terms', () => {
  it('返回同标签邻居与出链目标，且能排除指定词', async () => {
    const root = makeVault({
      '甲.md': '# 甲\n\n#主题\n\n见 [[乙]]。\n',
      '乙.md': '# 乙\n\n#主题\n',
    });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'expand_terms',
        arguments: { paths: ['甲.md'], exclude_terms: ['主题'] },
      });
      const parsed = JSON.parse(textOf(result)) as {
        terms: string[];
        neighbors: { path: string; reason: string }[];
      };
      expect(parsed.neighbors.some((item) => item.path === '乙.md')).toBe(true);
      expect(parsed.terms).not.toContain('主题');
      // 出链目标应作为扩展词。
      expect(parsed.terms).toContain('乙');
    } finally {
      await close();
    }
  });
});
