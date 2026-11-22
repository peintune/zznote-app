/**
 * 笔记级隐私开关：写工具（MCP-03）。
 *
 * 写工具有一条读工具没有的旁路：**写成功与否本身就是探测手段**。
 * 所以这里的断言是「错误措辞与不存在的文件逐字相同」，而不只是「没写进去」。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  SECRETS,
  baseFiles,
  cleanupVaults,
  connect,
  expectNoSecret,
  makeVault,
  textOf,
} from './helpers';

afterEach(cleanupVaults);

describe('写工具：私密笔记改不了，也探测不了', () => {
  const writable = { include: [], exclude: [], readonly: false, pro: true };

  it('append_to_note / update_note 对私密笔记与不存在的文件报同样的错，且文件不变', async () => {
    const root = makeVault(baseFiles());
    const before = readFileSync(path.join(root, 'SECRET_FILE.md'), 'utf8');
    const { client, close } = await connect(root, writable);
    try {
      const cases: { name: string; args: (file: string) => Record<string, unknown> }[] = [
        { name: 'append_to_note', args: (file) => ({ path: file, content: '追加' }) },
        {
          name: 'update_note',
          // 用私密笔记里真实存在的句子当 old_text：若没拦，会直接替换成功。
          args: (file) => ({ path: file, old_text: '秘密正文XYZ', new_text: '被改写' }),
        },
      ];
      for (const { name, args } of cases) {
        const hidden = await client.callTool({ name, arguments: args('SECRET_FILE.md') });
        const missing = await client.callTool({ name, arguments: args('NO_SUCH_FILE.md') });
        expect((hidden as { isError?: boolean }).isError, name).toBe(true);
        expectNoSecret(textOf(hidden), name);
        expect(textOf(hidden), `${name} 的错误措辞与不存在文件不同`).toBe(textOf(missing));
      }
      expect(readFileSync(path.join(root, 'SECRET_FILE.md'), 'utf8')).toBe(before);
    } finally {
      await close();
    }
  });

  it('update_note 用不存在的片段试探：私密与否都得到同一句话', async () => {
    // 若先比对 old_text 再检查隐私，「没找到」与「文件不存在」措辞不同，
    // Agent 就能用这个差异确认路径下有文件。
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root, writable);
    try {
      const result = await client.callTool({
        name: 'update_note',
        arguments: { path: 'SECRET_FILE.md', old_text: '绝对不存在的片段', new_text: 'x' },
      });
      const missing = await client.callTool({
        name: 'update_note',
        arguments: { path: 'NO_SUCH_FILE.md', old_text: '绝对不存在的片段', new_text: 'x' },
      });
      expect(textOf(result)).toBe(textOf(missing));
    } finally {
      await close();
    }
  });

  it('create_note 不能覆盖它，错误里没有它的内容', async () => {
    const root = makeVault(baseFiles());
    const before = readFileSync(path.join(root, 'SECRET_FILE.md'), 'utf8');
    const { client, close } = await connect(root, writable);
    try {
      const result = await client.callTool({
        name: 'create_note',
        arguments: { path: 'SECRET_FILE.md', content: '想覆盖' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
      // 路径是调用方自己传的，回显它不算泄露；标题、正文、标签不能出现。
      for (const secret of SECRETS.filter((item) => item !== 'SECRET_FILE')) {
        expect(textOf(result)).not.toContain(secret);
      }
      expect(readFileSync(path.join(root, 'SECRET_FILE.md'), 'utf8')).toBe(before);
    } finally {
      await close();
    }
  });

  it('add_to_inbox：今天的收集箱被标成私密时不写入', async () => {
    const day = new Date();
    const name = [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0'),
    ].join('-');
    const root = makeVault({});
    mkdirSync(path.join(root, '收集箱'), { recursive: true });
    const original = '---\nmcp: false\n---\n- 我自己的私人想法\n';
    writeFileSync(path.join(root, '收集箱', `${name}.md`), original);

    const { client, close } = await connect(root, writable);
    try {
      const result = await client.callTool({
        name: 'add_to_inbox',
        arguments: { content: 'Agent 想写的一条' },
      });
      expect((result as { isError?: boolean }).isError).toBe(true);
      expect(textOf(result)).not.toContain('我自己的私人想法');
      expect(readFileSync(path.join(root, '收集箱', `${name}.md`), 'utf8')).toBe(original);
    } finally {
      await close();
    }
  });

  it('公开笔记的写入不受影响', async () => {
    const root = makeVault(baseFiles());
    const { client, close } = await connect(root, writable);
    try {
      const result = await client.callTool({
        name: 'append_to_note',
        arguments: { path: '公开目标.md', content: '新增一行' },
      });
      expect((result as { isError?: boolean }).isError).toBeUndefined();
      expect(readFileSync(path.join(root, '公开目标.md'), 'utf8')).toContain('新增一行');
    } finally {
      await close();
    }
  });
});
