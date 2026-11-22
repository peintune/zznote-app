/**
 * 笔记级隐私开关在全部 MCP 工具上的协议层验证（MCP-03）。
 *
 * 方法：库里放一篇 `mcp: false` 的笔记，路径、标题、正文、标签都带独一无二的哨兵串。
 * 对每个工具的**完整输出**断言「哨兵串一个字都不出现」。只断言「结果里没有这个路径」
 * 不够：标签计数、反链标题、提及片段、同标签邻居、分页游标，都可能把私密笔记带出来。
 */

import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { Vault } from '@zznote/core';
import { afterEach, describe, expect, it } from 'vitest';

import { readNote, type ToolContext } from '../src/tools';
import {
  PRIVATE,
  baseFiles,
  cleanupVaults,
  connect,
  expectNoSecret,
  makeVault,
  textOf,
} from './helpers';

afterEach(cleanupVaults);

describe('读工具：私密笔记看不见', () => {
  it('search_notes 搜不到它的正文、标题与文件名', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      for (const query of ['秘密正文XYZ', '秘密标题XYZ', 'SECRET_FILE']) {
        const text = textOf(await client.callTool({ name: 'search_notes', arguments: { query } }));
        expectNoSecret(text, `search_notes(${query})`);
      }
      // 公开笔记不受影响。
      const open = textOf(
        await client.callTool({ name: 'search_notes', arguments: { query: '关键词ABC' } }),
      );
      expect(open).toContain('公开目标.md');
    } finally {
      await close();
    }
  });

  it('read_note 读它与读不存在的文件，错误逐字相同', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      const hidden = await client.callTool({
        name: 'read_note',
        arguments: { path: 'SECRET_FILE.md' },
      });
      const missing = await client.callTool({
        name: 'read_note',
        arguments: { path: 'NO_SUCH_FILE.md' },
      });
      expect((hidden as { isError?: boolean }).isError).toBe(true);
      expectNoSecret(textOf(hidden), 'read_note');
      // 把各自的路径替换掉再比：只能有路径本身不同，不能有措辞差异。
      expect(textOf(hidden)).toBe(textOf(missing));
    } finally {
      await close();
    }
  });

  it('read_note 带 heading / 行范围也读不到', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      for (const args of [
        { path: 'SECRET_FILE.md', heading: '秘密标题XYZ' },
        { path: 'SECRET_FILE.md', start_line: 1, end_line: 3 },
      ]) {
        const result = await client.callTool({ name: 'read_note', arguments: args });
        expect((result as { isError?: boolean }).isError).toBe(true);
        expectNoSecret(textOf(result), 'read_note 截取');
      }
    } finally {
      await close();
    }
  });

  it('list_notes 不列出它，分页游标也不暴露被藏起来的数量', async () => {
    const files: Record<string, string> = { 'SECRET_FILE.md': PRIVATE };
    for (const name of ['甲', '乙', '丙']) files[`${name}.md`] = `# ${name}\n`;
    const root = makeVault(files);
    const { client, close } = await connect(root);
    try {
      const all = textOf(await client.callTool({ name: 'list_notes', arguments: {} }));
      expectNoSecret(all, 'list_notes');

      // 一共 3 篇可见：limit=3 恰好一页装下，不该有下一页。
      const page = JSON.parse(
        textOf(await client.callTool({ name: 'list_notes', arguments: { limit: 3 } })),
      ) as { entries: unknown[]; nextCursor: string | null };
      expect(page.entries).toHaveLength(3);
      expect(page.nextCursor).toBeNull();
    } finally {
      await close();
    }
  });

  it('get_recent 不列出它', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      const text = textOf(await client.callTool({ name: 'get_recent', arguments: { days: 1 } }));
      expectNoSecret(text, 'get_recent');
      expect(text).toContain('公开目标.md');
    } finally {
      await close();
    }
  });

  it('get_links：私密笔记不出现在公开笔记的反链和提及里', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      const text = textOf(
        await client.callTool({ name: 'get_links', arguments: { path: '公开目标.md' } }),
      );
      expectNoSecret(text, 'get_links');
      // 公开的反链与提及照常给。后者同时证明夹具确实走到了「提及」这条路径，
      // 否则上面的断言对 mentions 是空转。
      expect(text).toContain('公开链接.md');
      expect(text).toContain('公开提及.md');
    } finally {
      await close();
    }
  });

  it('get_links 对私密笔记本身与读不存在文件一样', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      const hidden = await client.callTool({
        name: 'get_links',
        arguments: { path: 'SECRET_FILE.md' },
      });
      expect((hidden as { isError?: boolean }).isError).toBe(true);
      expectNoSecret(textOf(hidden), 'get_links 私密本身');
    } finally {
      await close();
    }
  });

  it('list_tags：独有的标签消失，共有标签的计数不含它', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      const parsed = JSON.parse(
        textOf(await client.callTool({ name: 'list_tags', arguments: {} })),
      ) as { tags: { tag: string; count: number }[] };
      expectNoSecret(JSON.stringify(parsed), 'list_tags');
      // shared_tag：公开目标 + 公开邻居 = 2；若把私密笔记算进去会是 3。
      expect(parsed.tags.find((item) => item.tag === 'shared_tag')?.count).toBe(2);
    } finally {
      await close();
    }
  });

  it('expand_terms：同标签邻居里没有它；把它当输入时静默跳过', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root);
    try {
      const fromPublic = textOf(
        await client.callTool({ name: 'expand_terms', arguments: { paths: ['公开目标.md'] } }),
      );
      expectNoSecret(fromPublic, 'expand_terms 邻居');
      expect(fromPublic).toContain('公开邻居.md');

      // 与「路径不存在」一致：静默跳过，不抛错，也不带出它的标签和出链。
      const fromSecret = await client.callTool({
        name: 'expand_terms',
        arguments: { paths: ['SECRET_FILE.md', '公开目标.md'] },
      });
      expect((fromSecret as { isError?: boolean }).isError).toBeUndefined();
      expectNoSecret(textOf(fromSecret), 'expand_terms 输入');
    } finally {
      await close();
    }
  });

  it('索引落后于磁盘时也拦得住：先索引、后加上 mcp: false', async () => {
    // MCP 进程不维护索引：用户刚改完笔记，索引里还是旧内容。判定必须看磁盘。
    const root = makeVault({
      '后来私密.md': '# 后来私密\n\n独特词QWERTY。\n',
      '别的.md': '# 别的\n',
    });
    const { client, close } = await connect(root);
    try {
      const before = textOf(
        await client.callTool({ name: 'search_notes', arguments: { query: '独特词QWERTY' } }),
      );
      expect(before).toContain('后来私密.md');

      writeFileSync(
        path.join(root, '后来私密.md'),
        '---\nmcp: false\n---\n# 后来私密\n\n独特词QWERTY。\n',
      );
      // 不重建索引。
      const after = textOf(
        await client.callTool({ name: 'search_notes', arguments: { query: '独特词QWERTY' } }),
      );
      expect(after).not.toContain('后来私密.md');
    } finally {
      await close();
    }
  });
});

describe('检查与读取之间文件被改成私密', () => {
  it('read_note 在读到手的那份内容上再判定一次', async () => {
    const root = makeVault({ '竞态.md': '# 竞态\n\n秘密正文XYZ\n' });
    const real = new Vault(root);
    let calls = 0;
    // 第 1 次 resolve 来自隐私预检（此时文件还是公开的）；第 2 次来自 `vault.read`，
    // 在它真正读盘之前把文件改成私密，模拟用户恰好在这一刻保存。
    const vault = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== 'resolve') return Reflect.get(target, prop, receiver) as unknown;
        return async (relPath: string) => {
          calls += 1;
          if (calls === 2) {
            writeFileSync(path.join(root, '竞态.md'), '---\nmcp: false\n---\n秘密正文XYZ\n');
          }
          return target.resolve(relPath);
        };
      },
    });
    const ctx: ToolContext = {
      vault,
      indexer: {} as never,
      scope: { include: [], exclude: [], readonly: true },
    };

    await expect(readNote(ctx, { path: '竞态.md' })).rejects.toThrow('file is not readable');
    expect(calls).toBeGreaterThanOrEqual(2);
  });
});

describe('与范围白名单叠加', () => {
  it('list_tags 也遵守 exclude（MCP-03 之前它不看范围）', async () => {
    const root = makeVault({
      '私密区/甲.md': '#only_in_excluded\n',
      '公开/乙.md': '#visible_tag\n',
    });
    const { client, close } = await connect(root, {
      include: [],
      exclude: ['私密区'],
      readonly: true,
    });
    try {
      const text = textOf(await client.callTool({ name: 'list_tags', arguments: {} }));
      expect(text).not.toContain('only_in_excluded');
      expect(text).toContain('visible_tag');
    } finally {
      await close();
    }
  });
});
