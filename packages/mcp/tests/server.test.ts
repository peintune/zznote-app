/**
 * MCP Server 集成测试（MCP-01）。
 *
 * 用 SDK 的 `InMemoryTransport` 走**真实 JSON-RPC**：工具注册、schema 校验、
 * 结果序列化这三段只有接上协议才能验证（直接调 `tools.ts` 会漏掉「schema 写错
 * 导致客户端根本发不出请求」这类问题）。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { READONLY_TOOLS, WRITE_TOOLS } from '../src/server';
import { cleanupVaults, connect, makeVault, textOf } from './helpers';

afterEach(cleanupVaults);

describe('工具注册', () => {
  it('七个只读工具与四个写工具都注册了，带 description 与 inputSchema', async () => {
    const root = makeVault({ 'a.md': '# 甲\n' });
    const { client, close } = await connect(root);
    try {
      const list = await client.listTools();
      const names = list.tools.map((tool) => tool.name).sort();
      // MCP-02：写工具也注册（只读模式下调用会被拒绝，不靠「不注册」来限制）。
      expect(names).toEqual([...READONLY_TOOLS, ...WRITE_TOOLS].sort());

      for (const tool of list.tools) {
        expect(tool.description ?? '').not.toBe('');
        expect(tool.inputSchema).toBeTruthy();
      }
    } finally {
      await close();
    }
  });

  it('只读工具标 readOnlyHint、写工具标 readOnlyHint=false', async () => {
    const root = makeVault({ 'a.md': '# 甲\n' });
    const { client, close } = await connect(root);
    try {
      const list = await client.listTools();
      for (const tool of list.tools) {
        const shouldBeReadonly = (READONLY_TOOLS as readonly string[]).includes(tool.name);
        // MCP-02：写工具必须显式标 `readOnlyHint: false`，
        // 否则客户端会以为它们是安全的、可能自动执行而不提示用户。
        expect(tool.annotations?.readOnlyHint, `${tool.name}`).toBe(shouldBeReadonly);
      }
    } finally {
      await close();
    }
  });
});

describe('search_notes', () => {
  it('命中正文关键词并返回路径与片段', async () => {
    const root = makeVault({
      '专利.md': '# 专利\n\n智慧芽专利检索系统支持 BM25 与 FTS5。\n',
      '无关.md': '# 别的\n\n完全不相干的内容。\n',
    });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'search_notes',
        arguments: { query: '专利检索' },
      });
      const text = textOf(result);
      expect(text).toContain('专利.md');
      expect(text).not.toContain('无关.md');
    } finally {
      await close();
    }
  });

  it('folder 参数能收窄范围', async () => {
    const root = makeVault({
      '甲/笔记.md': '# 甲\n\n共同的词。\n',
      '乙/笔记.md': '# 乙\n\n共同的词。\n',
    });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'search_notes',
        arguments: { query: '共同的词', folder: '甲' },
      });
      const text = textOf(result);
      expect(text).toContain('甲/笔记.md');
      expect(text).not.toContain('乙/笔记.md');
    } finally {
      await close();
    }
  });

  it('空 query 被 schema 拒绝', async () => {
    const root = makeVault({ 'a.md': '# 甲\n' });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({ name: 'search_notes', arguments: { query: '' } });
      expect((result as { isError?: boolean }).isError).toBe(true);
    } finally {
      await close();
    }
  });
});

describe('read_note', () => {
  it('返回正文与 frontmatter', async () => {
    const root = makeVault({
      'a.md': '---\ntitle: 我的标题\ntags: [甲]\n---\n\n# 正文\n\n内容。\n',
    });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({ name: 'read_note', arguments: { path: 'a.md' } });
      const text = textOf(result);
      expect(text).toContain('我的标题');
      expect(text).toContain('# 正文');
    } finally {
      await close();
    }
  });

  it('heading 只返回该标题下的内容', async () => {
    const root = makeVault({
      'a.md': '# 第一节\n\n第一节内容。\n\n# 第二节\n\n第二节内容。\n',
    });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'read_note',
        arguments: { path: 'a.md', heading: '第二节' },
      });
      const text = textOf(result);
      expect(text).toContain('第二节内容');
      expect(text).not.toContain('第一节内容');
    } finally {
      await close();
    }
  });

  it('找不到标题时报错（而不是返回全文）', async () => {
    const root = makeVault({ 'a.md': '# 甲\n\n内容。\n' });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'read_note',
        arguments: { path: 'a.md', heading: '不存在的标题' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
      expect(textOf(result)).toContain('没有找到标题');
    } finally {
      await close();
    }
  });

  it('行范围截取', async () => {
    const root = makeVault({ 'a.md': '行一\n行二\n行三\n行四\n' });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'read_note',
        arguments: { path: 'a.md', start_line: 2, end_line: 3 },
      });
      const text = textOf(result);
      expect(text).toContain('行二');
      expect(text).toContain('行三');
      expect(text).not.toContain('行一');
      expect(text).not.toContain('行四');
    } finally {
      await close();
    }
  });
});

describe('范围白名单与越权', () => {
  it('exclude 里的目录读不到', async () => {
    const root = makeVault({ '私密/秘密.md': '# 秘密\n\n不能看。\n', '公开.md': '# 公开\n' });
    const { client, close } = await connect(root, {
      include: [],
      exclude: ['私密'],
      readonly: true,
    });
    try {
      const result = await client.callTool({
        name: 'read_note',
        arguments: { path: '私密/秘密.md' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
      expect(textOf(result)).toContain('不在允许访问的范围');
    } finally {
      await close();
    }
  });

  it('include 之外读不到', async () => {
    const root = makeVault({ '项目/甲.md': '# 甲\n', '别处/乙.md': '# 乙\n' });
    const { client, close } = await connect(root, {
      include: ['项目'],
      exclude: [],
      readonly: true,
    });
    try {
      const ok = await client.callTool({ name: 'read_note', arguments: { path: '项目/甲.md' } });
      expect((ok as { isError?: boolean }).isError).toBeUndefined();

      const denied = await client.callTool({
        name: 'read_note',
        arguments: { path: '别处/乙.md' },
      });
      expect((denied as { isError?: boolean }).isError).toBe(true);
    } finally {
      await close();
    }
  });

  it('路径穿越被路径守卫拒绝', async () => {
    const root = makeVault({ 'a.md': '# 甲\n' });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'read_note',
        arguments: { path: '../外面.md' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
    } finally {
      await close();
    }
  });

  it('.zznote 永远不暴露', async () => {
    const root = makeVault({ 'a.md': '# 甲\n', '.zznote/config.json': '{}' });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'read_note',
        arguments: { path: '.zznote/config.json' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
    } finally {
      await close();
    }
  });

  it('list_notes 也不列被排除的目录', async () => {
    const root = makeVault({ '私密/秘密.md': '# 秘密\n', '公开.md': '# 公开\n' });
    const { client, close } = await connect(root, {
      include: [],
      exclude: ['私密'],
      readonly: true,
    });
    try {
      const result = await client.callTool({
        name: 'list_notes',
        arguments: { recursive: true },
      });
      const text = textOf(result);
      expect(text).toContain('公开.md');
      expect(text).not.toContain('秘密.md');
    } finally {
      await close();
    }
  });
});

describe('list_notes 与分页', () => {
  it('默认只列一层，recursive 才递归', async () => {
    const root = makeVault({ '根.md': '# 根\n', '子/内.md': '# 内\n' });
    const { client, close } = await connect(root);
    try {
      const flat = textOf(await client.callTool({ name: 'list_notes', arguments: {} }));
      expect(flat).toContain('根.md');
      expect(flat).not.toContain('内.md');

      const deep = textOf(
        await client.callTool({ name: 'list_notes', arguments: { recursive: true } }),
      );
      expect(deep).toContain('内.md');
    } finally {
      await close();
    }
  });

  it('limit + cursor 分页拿到全部', async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 5; index += 1) files[`笔记${index}.md`] = `# ${index}\n`;
    const root = makeVault(files);
    const { client, close } = await connect(root);
    try {
      const first = await client.callTool({ name: 'list_notes', arguments: { limit: 2 } });
      const firstPage = JSON.parse(textOf(first)) as {
        entries: unknown[];
        nextCursor: string | null;
      };
      expect(firstPage.entries).toHaveLength(2);
      expect(firstPage.nextCursor).toBe('2');

      const second = await client.callTool({
        name: 'list_notes',
        arguments: { limit: 2, cursor: firstPage.nextCursor ?? undefined },
      });
      const secondPage = JSON.parse(textOf(second)) as { entries: unknown[] };
      expect(secondPage.entries).toHaveLength(2);
    } finally {
      await close();
    }
  });
});

describe('只读模式', () => {
  it('没有任何写工具可用（调用不存在的工具报错）', async () => {
    const root = makeVault({ 'a.md': '# 甲\n' });
    const { client, close } = await connect(root);
    try {
      const result = await client.callTool({
        name: 'create_note',
        arguments: { path: 'b.md', content: 'x' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
    } finally {
      await close();
    }
  });

  it('只读模式下调用写工具被拒绝', async () => {
    // MCP-02 改变了策略：写工具**注册**（否则切换模式要重连），
    // 但调用时被拒绝。所以这里断言的是「调用失败」而不是「不在列表里」。
    const root = makeVault({ 'a.md': '# 甲\n' });
    const { client, close } = await connect(root);
    try {
      for (const write of ['create_note', 'update_note', 'append_to_note', 'add_to_inbox']) {
        const result = await client.callTool({
          name: write,
          arguments: { path: 'x.md', content: 'x' },
        });
        expect(result.isError, `${write} 在只读模式下应被拒绝`).toBe(true);
      }
    } finally {
      await close();
    }
  });
});
