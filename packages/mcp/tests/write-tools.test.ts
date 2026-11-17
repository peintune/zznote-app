/**
 * MCP 写工具（MCP-02）。
 *
 * 写工具的风险远高于读工具，所以测试重点是**拒绝**而不是成功路径：
 * 只读模式、已存在的文件、不唯一的片段、越界路径，全部要拒绝。
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Vault } from '@zznote/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  McpToolError,
  addToInbox,
  appendToNote,
  createNote,
  updateNote,
  type ToolContext,
} from '../src/index';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 建一个临时笔记库。 */
function makeContext(
  options: { readonly?: boolean; files?: Record<string, string> } = {},
): ToolContext {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-w-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(options.files ?? {})) {
    const file = path.join(root, relPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return {
    vault: new Vault(root),
    // 写工具不用索引，给一个占位即可。
    indexer: {} as never,
    scope: { include: [], exclude: [], readonly: options.readonly ?? false },
    now: () => new Date(2026, 10, 15, 10, 0, 0).getTime(),
  };
}

describe('只读模式', () => {
  it('四个写工具全部拒绝', async () => {
    const context = makeContext({ readonly: true, files: { 'a.md': '# A\n' } });
    await expect(createNote(context, { path: 'b.md', content: 'x' })).rejects.toThrow(McpToolError);
    await expect(appendToNote(context, { path: 'a.md', content: 'x' })).rejects.toThrow(
      McpToolError,
    );
    await expect(
      updateNote(context, { path: 'a.md', old_text: 'A', new_text: 'B' }),
    ).rejects.toThrow(McpToolError);
    await expect(addToInbox(context, { content: 'x' })).rejects.toThrow(McpToolError);
  });

  it('错误信息说明需要读写权限', async () => {
    const context = makeContext({ readonly: true });
    await expect(createNote(context, { path: 'a.md', content: 'x' })).rejects.toThrow('读写权限');
  });
});

describe('Pro 边界', () => {
  it('明确非 Pro 时拒绝写入', async () => {
    const context = makeContext();
    context.scope.pro = false;
    await expect(createNote(context, { path: 'a.md', content: 'x' })).rejects.toThrow('需要 Pro');
  });

  it('Pro 状态未知时放行（MCP 进程可能拿不到授权）', async () => {
    // 未知时拒绝会让「App 没运行」变成「写不了」——而真正的边界在 App 设置页。
    const context = makeContext();
    expect(context.scope.pro).toBeUndefined();
    await expect(createNote(context, { path: 'a.md', content: 'x' })).resolves.toBeDefined();
  });

  it('是 Pro 时正常写入', async () => {
    const context = makeContext();
    context.scope.pro = true;
    await expect(createNote(context, { path: 'a.md', content: 'x' })).resolves.toBeDefined();
  });
});

describe('路径守卫', () => {
  it('符号链接指向库外时拒绝写入，且库外没有产生文件', async () => {
    // 行为测试：`Vault.write` 自己也有守卫，所以这条不能单独证明 MCP 层守卫生效。
    // 守卫曾经没有 await，真正的回归信号是 Vitest 的「未处理拒绝」（会让整个 `pnpm test` 退出码非零）。
    const context = makeContext();
    const outside = mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-out-'));
    roots.push(outside);
    symlinkSync(outside, path.join(context.vault.root, 'link'));
    await expect(createNote(context, { path: 'link/x.md', content: 'x' })).rejects.toThrow();
    expect(existsSync(path.join(outside, 'x.md'))).toBe(false);
  });
});

describe('createNote', () => {
  it('创建新文件', async () => {
    const context = makeContext();
    const result = await createNote(context, { path: '新笔记.md', content: '# 标题\n\n正文' });
    expect(result.path).toBe('新笔记.md');
    const written = readFileSync(path.join(context.vault.root, '新笔记.md'), 'utf8');
    expect(written).toContain('# 标题');
  });

  it('文件已存在时报错**而不是覆盖**', async () => {
    // 外部 Agent 对路径是否已存在常常判断错，自动覆盖等于静默丢笔记。
    const context = makeContext({ files: { 'a.md': '原有内容' } });
    await expect(createNote(context, { path: 'a.md', content: '新内容' })).rejects.toThrow(
      '已存在',
    );
    // 原内容必须还在。
    expect(readFileSync(path.join(context.vault.root, 'a.md'), 'utf8')).toBe('原有内容');
  });

  it('支持 frontmatter', async () => {
    const context = makeContext();
    await createNote(context, {
      path: 'a.md',
      content: '正文',
      frontmatter: { title: '标题', source: 'https://example.com' },
    });
    const written = readFileSync(path.join(context.vault.root, 'a.md'), 'utf8');
    expect(written.startsWith('---')).toBe(true);
    expect(written).toContain('title: 标题');
    // URL 含冒号必须加引号，否则 YAML 解析成嵌套。
    expect(written).toContain('source: "https://example.com"');
  });

  it('拒绝非 Markdown 扩展名', async () => {
    const context = makeContext();
    await expect(createNote(context, { path: 'a.txt', content: 'x' })).rejects.toThrow('Markdown');
  });

  it('拒绝点开头的目录', async () => {
    const context = makeContext();
    await expect(createNote(context, { path: '.zznote/a.md', content: 'x' })).rejects.toThrow(
      '不在允许范围',
    );
  });

  it('拒绝路径穿越', async () => {
    const context = makeContext();
    await expect(createNote(context, { path: '../outside.md', content: 'x' })).rejects.toThrow();
  });

  it('尊重 exclude 范围', async () => {
    const context = makeContext();
    context.scope.exclude = ['私密'];
    await expect(createNote(context, { path: '私密/a.md', content: 'x' })).rejects.toThrow('范围');
  });
});

describe('appendToNote', () => {
  it('追加到末尾', async () => {
    const context = makeContext({ files: { 'a.md': '# 标题\n\n第一段\n' } });
    await appendToNote(context, { path: 'a.md', content: '第二段' });
    const written = readFileSync(path.join(context.vault.root, 'a.md'), 'utf8');
    expect(written).toContain('第一段');
    expect(written).toContain('第二段');
    // 段落之间有空行。
    expect(written).toMatch(/第一段\n\n第二段/);
  });

  it('追加到指定标题的小节末尾', async () => {
    const context = makeContext({
      files: {
        'a.md': '# 甲\n\n甲的内容\n\n## 乙\n\n乙的内容\n\n## 丙\n\n丙的内容\n',
      },
    });
    await appendToNote(context, { path: 'a.md', content: '乙的新增', heading: '乙' });
    const written = readFileSync(path.join(context.vault.root, 'a.md'), 'utf8');
    const lines = written.split('\n');
    const idx乙 = lines.findIndex((line) => line.includes('乙的内容'));
    const idx新增 = lines.findIndex((line) => line.includes('乙的新增'));
    const idx丙 = lines.findIndex((line) => line.includes('## 丙'));
    // 新增必须在「乙的内容」之后、「## 丙」之前。
    expect(idx新增).toBeGreaterThan(idx乙);
    expect(idx新增).toBeLessThan(idx丙);
  });

  it('标题不存在时报错', async () => {
    const context = makeContext({ files: { 'a.md': '# 甲\n' } });
    await expect(
      appendToNote(context, { path: 'a.md', content: 'x', heading: '不存在的标题' }),
    ).rejects.toThrow('没有找到标题');
  });

  it('空内容被拒绝', async () => {
    const context = makeContext({ files: { 'a.md': '# 甲\n' } });
    await expect(appendToNote(context, { path: 'a.md', content: '   ' })).rejects.toThrow('为空');
  });

  it('文件不存在时报错', async () => {
    const context = makeContext();
    await expect(appendToNote(context, { path: 'nope.md', content: 'x' })).rejects.toThrow();
  });
});

describe('updateNote', () => {
  it('唯一片段被替换', async () => {
    const context = makeContext({ files: { 'a.md': '# 标题\n\n这句话要改。\n\n另一段。\n' } });
    await updateNote(context, {
      path: 'a.md',
      old_text: '这句话要改。',
      new_text: '这句话改好了。',
    });
    const written = readFileSync(path.join(context.vault.root, 'a.md'), 'utf8');
    expect(written).toContain('这句话改好了。');
    expect(written).not.toContain('这句话要改。');
    // 其它内容不受影响。
    expect(written).toContain('另一段。');
  });

  it('片段不存在时报错（提示可能已变更）', async () => {
    const context = makeContext({ files: { 'a.md': '# 标题\n' } });
    await expect(
      updateNote(context, { path: 'a.md', old_text: '不存在的句子', new_text: 'x' }),
    ).rejects.toThrow('没有找到');
  });

  it('片段出现多次时拒绝（不猜改哪一处）', async () => {
    // 这是最关键的一条：猜错会改到用户不想改的地方。
    const context = makeContext({ files: { 'a.md': '重复的句子。\n\n重复的句子。\n' } });
    await expect(
      updateNote(context, { path: 'a.md', old_text: '重复的句子。', new_text: '新的句子。' }),
    ).rejects.toThrow('2 处');
  });

  it('命中多次时不改文件', async () => {
    const context = makeContext({ files: { 'a.md': '甲的句子。\n\n甲的句子。\n' } });
    const before = readFileSync(path.join(context.vault.root, 'a.md'), 'utf8');
    await updateNote(context, { path: 'a.md', old_text: '甲的句子。', new_text: '乙' }).catch(
      () => undefined,
    );
    expect(readFileSync(path.join(context.vault.root, 'a.md'), 'utf8')).toBe(before);
  });

  it('old_text 为空被拒绝', async () => {
    const context = makeContext({ files: { 'a.md': '# 甲\n' } });
    await expect(
      updateNote(context, { path: 'a.md', old_text: '', new_text: 'x' }),
    ).rejects.toThrow('不能为空');
  });

  it('新旧相同被拒绝（无需修改）', async () => {
    const context = makeContext({ files: { 'a.md': '相同的文字\n' } });
    await expect(
      updateNote(context, { path: 'a.md', old_text: '相同的文字', new_text: '相同的文字' }),
    ).rejects.toThrow('相同');
  });
});

describe('addToInbox', () => {
  it('创建今天的收集箱并追加', async () => {
    const context = makeContext();
    const result = await addToInbox(context, { content: '一条想法' });
    expect(result.path).toBe('收集箱/2026-11-15.md');
    const written = readFileSync(path.join(context.vault.root, result.path), 'utf8');
    expect(written).toContain('- 一条想法');
  });

  it('同一天的第二条追加到同一文件', async () => {
    const context = makeContext();
    await addToInbox(context, { content: '第一条' });
    await addToInbox(context, { content: '第二条' });
    const written = readFileSync(path.join(context.vault.root, '收集箱/2026-11-15.md'), 'utf8');
    expect(written).toContain('第一条');
    expect(written).toContain('第二条');
    // 标题只出现一次。
    expect(written.split('# 2026-11-15').length).toBe(2);
  });

  it('带来源时附在行尾', async () => {
    const context = makeContext();
    const result = await addToInbox(context, {
      content: '一条想法',
      source: 'https://example.com',
    });
    const written = readFileSync(path.join(context.vault.root, result.path), 'utf8');
    expect(written).toContain('（来源：https://example.com）');
  });

  it('空内容被拒绝', async () => {
    const context = makeContext();
    await expect(addToInbox(context, { content: '   ' })).rejects.toThrow('为空');
  });
});

describe('写前快照', () => {
  it('修改前会存一份历史版本', async () => {
    const context = makeContext({ files: { 'a.md': '原始内容\n' } });
    await updateNote(context, { path: 'a.md', old_text: '原始内容', new_text: '新内容' });

    // 历史目录里应该有快照（ED-06 的 `.zznote/history`）。
    const historyRoot = path.join(context.vault.root, '.zznote', 'history');
    expect(existsSync(historyRoot)).toBe(true);
    const dirs = readdirSync(historyRoot);
    expect(dirs.length).toBeGreaterThan(0);
  });
});
