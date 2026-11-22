/**
 * 范围白名单：同一个文件的不同写法、符号链接都不能绕过 exclude（MCP-05）。
 *
 * 每个用例的夹具里都有一个**可读的对照**（如 `open.md`），证明「被拦」不是因为
 * 整个库都读不了，也不是路径写错了。
 */

import { readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';

import { Vault } from '@zznote/core';
import { afterEach, describe, expect, it } from 'vitest';

import { canonicalKey, inScopeKey, inScopePhysical } from '../src/scope';
import type { McpScope } from '../src/tools';
import { cleanupVaults, connect, makeVault, textOf } from './helpers';

afterEach(cleanupVaults);

const SECRET = 'SECRETBODY_MARK';
const readonly = (exclude: string[], include: string[] = []): McpScope => ({
  include,
  exclude,
  readonly: true,
});

describe('canonicalKey', () => {
  it.each([
    ['私密/a.md', '私密/a.md'],
    ['./私密/a.md', '私密/a.md'],
    ['私密//a.md', '私密/a.md'],
    ['私密/./a.md', '私密/a.md'],
    ['私密\\a.md', '私密/a.md'],
    ['Private/A.md', 'private/a.md'],
    ['/私密/a.md', '私密/a.md'],
  ])('%s → %s', (input, expected) => {
    expect(canonicalKey(input)).toBe(expected);
  });

  it('分解形式与预组合形式的 é 归一到同一个', () => {
    expect(canonicalKey('café/a.md')).toBe(canonicalKey('café/a.md'));
  });
});

describe('inScopeKey', () => {
  it('exclude 前缀按目录边界匹配，不误伤同前缀的兄弟目录', () => {
    const scope = readonly(['私密']);
    expect(inScopeKey(canonicalKey('私密/a.md'), scope)).toBe(false);
    expect(inScopeKey(canonicalKey('私密.md'), scope)).toBe(true);
    expect(inScopeKey(canonicalKey('私密2/a.md'), scope)).toBe(true);
  });

  it('范围里的前缀也规范化：写 `Private/` 与 `private` 等价', () => {
    expect(inScopeKey(canonicalKey('private/a.md'), readonly(['Private/']))).toBe(false);
  });

  it('include 同样大小写不敏感', () => {
    const scope = readonly([], ['项目']);
    expect(inScopeKey(canonicalKey('项目/a.md'), scope)).toBe(true);
    expect(inScopeKey(canonicalKey('别处/a.md'), scope)).toBe(false);
  });

  it('include 的大小写也不敏感（ASCII：中文没有大小写，测不出这条）', () => {
    const scope = readonly([], ['Proj']);
    expect(inScopeKey(canonicalKey('proj/a.md'), scope)).toBe(true);
    expect(inScopeKey(canonicalKey('PROJ/a.md'), scope)).toBe(true);
    expect(inScopeKey(canonicalKey('other/a.md'), scope)).toBe(false);
  });

  it('点开头的段与 node_modules 永远不在范围内', () => {
    expect(inScopeKey(canonicalKey('.zznote/x.md'), readonly([]))).toBe(false);
    expect(inScopeKey(canonicalKey('a/.git/x.md'), readonly([]))).toBe(false);
    expect(inScopeKey(canonicalKey('node_modules/x.md'), readonly([]))).toBe(false);
  });
});

describe('读工具：换写法不能绕过 exclude', () => {
  const nfd = 'café';
  const nfc = 'café';

  it.each([
    ['大小写不同', 'private/s.md'],
    ['全大写', 'PRIVATE/S.MD'],
    ['分解形式的 é', `${nfd}/t.md`],
    ['./ 前缀', './Private/s.md'],
    ['重复斜杠', 'Private//s.md'],
    ['中间的 ./', 'Private/./s.md'],
    ['反斜杠', 'Private\\s.md'],
  ])('%s', async (_name, requested) => {
    const root = makeVault({
      'Private/s.md': `# s\n\n${SECRET}\n`,
      [`${nfc}/t.md`]: `# t\n\n${SECRET}\n`,
      'open.md': '# open\n\n可读\n',
    });
    const { client, close } = await connect(root, readonly(['Private', nfc]));
    try {
      const blocked = await client.callTool({ name: 'read_note', arguments: { path: requested } });
      expect(textOf(blocked)).not.toContain(SECRET);
      expect((blocked as { isError?: boolean }).isError).toBe(true);

      // 对照：同一个连接里别的笔记照常可读。
      const ok = await client.callTool({ name: 'read_note', arguments: { path: 'open.md' } });
      expect(textOf(ok)).toContain('可读');
    } finally {
      await close();
    }
  });

  it('list_notes 换大小写也列不出被排除目录', async () => {
    const root = makeVault({ 'Private/s.md': `# s\n\n${SECRET}\n`, 'open.md': '# open\n' });
    const { client, close } = await connect(root, readonly(['Private']));
    try {
      const listed = await client.callTool({
        name: 'list_notes',
        arguments: { folder: 'private' },
      });
      expect((listed as { isError?: boolean }).isError).toBe(true);
      expect(textOf(listed)).not.toContain('s.md');
    } finally {
      await close();
    }
  });
});

describe('符号链接不能把调用方带进被排除的目录', () => {
  function withLink() {
    const root = makeVault({
      '私密/p.md': `# p\n\n${SECRET}\n`,
      '公开/a.md': '# a\n\n可读\n',
    });
    symlinkSync(path.join(root, '私密'), path.join(root, '公开', 'link'));
    return root;
  }

  it('read_note 经链接读被排除目录里的文件：被拒，且错误与直接读一致', async () => {
    const root = withLink();
    const { client, close } = await connect(root, readonly(['私密']));
    try {
      const viaLink = await client.callTool({
        name: 'read_note',
        arguments: { path: '公开/link/p.md' },
      });
      const direct = await client.callTool({
        name: 'read_note',
        arguments: { path: '私密/p.md' },
      });
      expect((viaLink as { isError?: boolean }).isError).toBe(true);
      expect(textOf(viaLink)).not.toContain(SECRET);
      // 分不出是「路径本身」还是「链接指向」被拒。
      expect(textOf(viaLink)).toBe(textOf(direct));

      const ok = await client.callTool({ name: 'read_note', arguments: { path: '公开/a.md' } });
      expect(textOf(ok)).toContain('可读');
    } finally {
      await close();
    }
  });

  it('只有链接而没有 exclude 时仍可读：证明被拒的原因确实是 exclude', async () => {
    const root = withLink();
    const { client, close } = await connect(root, readonly([]));
    try {
      const viaLink = await client.callTool({
        name: 'read_note',
        arguments: { path: '公开/link/p.md' },
      });
      expect(textOf(viaLink)).toContain(SECRET);
    } finally {
      await close();
    }
  });

  it('include 之外的链接目标同样被拒', async () => {
    const root = withLink();
    const { client, close } = await connect(root, readonly([], ['公开']));
    try {
      const viaLink = await client.callTool({
        name: 'read_note',
        arguments: { path: '公开/link/p.md' },
      });
      expect((viaLink as { isError?: boolean }).isError).toBe(true);
      expect(textOf(viaLink)).not.toContain(SECRET);
    } finally {
      await close();
    }
  });

  it('inScopePhysical：不存在的路径按最近的存在祖先解开链接', async () => {
    const root = withLink();
    const vault = new Vault(root);
    const scope = readonly(['私密']);
    expect(await inScopePhysical(vault, '公开/link/new.md', scope)).toBe(false);
    expect(await inScopePhysical(vault, '公开/new.md', scope)).toBe(true);
  });

  it('解析不了的路径（循环符号链接）按范围外处理：拿不准就拒绝', async () => {
    const root = makeVault({ 'open.md': '# open\n' });
    symlinkSync(path.join(root, 'loop2'), path.join(root, 'loop1'));
    symlinkSync(path.join(root, 'loop1'), path.join(root, 'loop2'));
    const vault = new Vault(root);
    expect(await inScopePhysical(vault, 'loop1/x.md', readonly([]))).toBe(false);
    // 对照：同一个库里正常路径在范围内，说明被拒的原因是链接循环而不是别的。
    expect(await inScopePhysical(vault, 'open.md', readonly([]))).toBe(true);
  });

  it('指向笔记库之外的链接按范围外处理', async () => {
    const outside = makeVault({ 'x.md': `# x\n\n${SECRET}\n` });
    const root = makeVault({ 'open.md': '# open\n' });
    symlinkSync(outside, path.join(root, 'out'));
    const vault = new Vault(root);
    expect(await inScopePhysical(vault, 'out/x.md', readonly([]))).toBe(false);
  });
});

describe('写工具：同样的绕过也被拦住，且文件不被改动', () => {
  const writable = (exclude: string[]): McpScope => ({
    include: [],
    exclude,
    readonly: false,
    pro: true,
  });

  it('换大小写不能改被排除目录里的笔记', async () => {
    const root = makeVault({ 'Private/s.md': '# s\n\n原文\n', 'open.md': '# open\n' });
    const before = readFileSync(path.join(root, 'Private/s.md'), 'utf8');
    const { client, close } = await connect(root, writable(['Private']));
    try {
      for (const call of [
        { name: 'append_to_note', arguments: { path: 'private/s.md', content: 'AGENT_WROTE' } },
        {
          name: 'update_note',
          arguments: { path: 'PRIVATE/s.md', old_text: '原文', new_text: 'AGENT_WROTE' },
        },
      ]) {
        const result = await client.callTool(call);
        expect((result as { isError?: boolean }).isError, call.name).toBe(true);
      }
      expect(readFileSync(path.join(root, 'Private/s.md'), 'utf8')).toBe(before);

      // 对照：非排除目录可写。
      const ok = await client.callTool({
        name: 'append_to_note',
        arguments: { path: 'open.md', content: '新增' },
      });
      expect((ok as { isError?: boolean }).isError).toBeUndefined();
    } finally {
      await close();
    }
  });

  it('经链接在被排除目录里新建文件被拦住，文件没有落盘', async () => {
    const root = makeVault({ '私密/p.md': '# p\n', '公开/a.md': '# a\n' });
    symlinkSync(path.join(root, '私密'), path.join(root, '公开', 'link'));
    const { client, close } = await connect(root, writable(['私密']));
    try {
      const result = await client.callTool({
        name: 'create_note',
        arguments: { path: '公开/link/new.md', content: 'x' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
      expect(() => readFileSync(path.join(root, '私密/new.md'))).toThrow();

      const ok = await client.callTool({
        name: 'create_note',
        arguments: { path: '公开/new.md', content: 'x' },
      });
      expect((ok as { isError?: boolean }).isError).toBeUndefined();
    } finally {
      await close();
    }
  });
});
