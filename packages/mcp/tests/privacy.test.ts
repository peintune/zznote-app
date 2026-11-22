/**
 * 笔记级隐私开关的判定逻辑（MCP-03）。
 *
 * 这里测「什么算私密」。重点是两个方向的错：
 * - 漏判（该藏的露出来）：泄露，最严重；
 * - 误判（不该藏的被藏）：Agent 看不到本该看到的笔记，用户会困惑。
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Vault } from '@zznote/core';
import { afterEach, describe, expect, it } from 'vitest';

import { isPrivateContent, isPrivatePath } from '../src/privacy';
import type { ToolContext } from '../src/tools';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function contextWith(files: Record<string, string>): { ctx: ToolContext; root: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-priv-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(files)) {
    const target = path.join(root, relPath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const ctx = {
    vault: new Vault(root),
    indexer: {} as never,
    scope: { include: [], exclude: [], readonly: true },
  } satisfies ToolContext;
  return { ctx, root };
}

describe('isPrivateContent：哪些写法算私密', () => {
  it.each([
    ['布尔 false', '---\nmcp: false\n---\n正文'],
    ['带引号的 "false"', '---\nmcp: "false"\n---\n'],
    ["单引号 'False'", "---\nmcp: 'False'\n---\n"],
    ['大写 FALSE', '---\nmcp: FALSE\n---\n'],
    ['键名大写 MCP', '---\nMCP: false\n---\n'],
    ['no', '---\nmcp: no\n---\n'],
    ['off', '---\nmcp: off\n---\n'],
    ['数字 0', '---\nmcp: 0\n---\n'],
    ['值后带注释', '---\nmcp: false # 私人日记\n---\n'],
    ['夹在别的字段中间', '---\ntitle: 日记\nmcp: false\ntags: [a]\n---\n'],
    ['CRLF 换行', '---\r\nmcp: false\r\n---\r\n正文'],
    ['文件头有 BOM', '﻿---\nmcp: false\n---\n正文'],
    ['用 ... 结束 frontmatter', '---\nmcp: false\n...\n正文'],
    ['冒号前有空格', '---\nmcp : false\n---\n'],
    // 带引号的键只有 YAML 解析这条路径认得出来（逐行兜底只匹配裸键），
    // 所以它们分别守着「no/off/0 都算」「键名不分大小写」两条规则。
    ['引号键 + no', '---\n"mcp": no\n---\n'],
    ['引号键 + off', "---\n'mcp': off\n---\n"],
    ['引号键 + 字符串 "0"', '---\n"mcp": "0"\n---\n'],
    ['引号键 + 大写键名', '---\n"MCP": false\n---\n'],
    ['引号键 + 混合大小写', '---\n"Mcp": "No"\n---\n'],
  ])('%s → 私密', (_name, text) => {
    expect(isPrivateContent(text)).toBe(true);
  });

  it.each([
    ['没有 frontmatter', '# 标题\n\n正文'],
    ['mcp: true', '---\nmcp: true\n---\n'],
    ['没写 mcp', '---\ntitle: 公开\n---\n'],
    ['mcp 留空', '---\nmcp:\n---\n'],
    ['拼错的值 flase', '---\nmcp: flase\n---\n'],
    ['无关的字符串', '---\nmcp: maybe\n---\n'],
    ['嵌套结构里的同名键', '---\nmeta:\n  mcp: false\n---\n'],
    ['列表里的 false', '---\nmcp:\n  - false\n---\n'],
    ['正文里写了 mcp: false', '---\ntitle: 说明\n---\n要在 frontmatter 里写 mcp: false 才能隐藏。'],
    ['没有 frontmatter 时正文里的 YAML 示例', '# 示例\n\n```yaml\n---\nmcp: false\n---\n```\n'],
    ['键名只是前缀', '---\nmcp_enabled: false\n---\n'],
  ])('%s → 照常暴露', (_name, text) => {
    expect(isPrivateContent(text)).toBe(false);
  });

  it('同一份 frontmatter 里别处有 YAML 语法错误，也不能让 mcp: false 失效', () => {
    // yaml 解析失败时 data 为空，若只看解析结果，这篇私密笔记会露出来。
    const broken = '---\ntitle: [没有闭合\nmcp: false\n---\n正文';
    expect(isPrivateContent(broken)).toBe(true);
  });

  it('只读了文件头且 frontmatter 没读完时：以 --- 开头按私密，否则不按', () => {
    const unfinished = '---\ntitle: 很长的 frontmatter\n';
    expect(isPrivateContent(unfinished, false)).toBe(true);
    expect(isPrivateContent(unfinished, true)).toBe(false);
    expect(isPrivateContent('# 没有 frontmatter\n', false)).toBe(false);
  });
});

describe('isPrivatePath：读磁盘判定', () => {
  it('私密与公开笔记', async () => {
    const { ctx } = contextWith({
      '私密.md': '---\nmcp: false\n---\n内容',
      '公开.md': '---\nmcp: true\n---\n内容',
      '无头.md': '# 内容',
    });
    expect(await isPrivatePath(ctx, '私密.md')).toBe(true);
    expect(await isPrivatePath(ctx, '公开.md')).toBe(false);
    expect(await isPrivatePath(ctx, '无头.md')).toBe(false);
  });

  it('文件不存在时按私密处理（拿不准就隐藏）', async () => {
    const { ctx } = contextWith({});
    expect(await isPrivatePath(ctx, '不存在.md')).toBe(true);
  });

  it('只对 Markdown 生效：别的格式没有 frontmatter 的概念', async () => {
    const { ctx } = contextWith({ '说明.txt': '---\nmcp: false\n---\n' });
    expect(await isPrivatePath(ctx, '说明.txt')).toBe(false);
  });

  it('frontmatter 超过 8KB 时继续读，末尾的 mcp: false 仍然生效', async () => {
    const filler = Array.from({ length: 600 }, (_, i) => `field${i}: 值${i}`).join('\n');
    const text = `---\n${filler}\nmcp: false\n---\n正文`;
    expect(Buffer.byteLength(text)).toBeGreaterThan(8 * 1024);
    const { ctx } = contextWith({ '长头.md': text });
    expect(await isPrivatePath(ctx, '长头.md')).toBe(true);
  });

  it('frontmatter 超过 8KB 但没有 mcp: false 时照常暴露（不能因为头长就误藏）', async () => {
    // 这条守着「第二档读取」：它坏了，所有 frontmatter 超过 8KB 的公开笔记都会被藏起来。
    const filler = Array.from({ length: 600 }, (_, i) => `field${i}: 值${i}`).join('\n');
    const text = `---\n${filler}\nmcp: true\n---\n正文`;
    expect(Buffer.byteLength(text)).toBeGreaterThan(8 * 1024);
    const { ctx } = contextWith({ '长头公开.md': text });
    expect(await isPrivatePath(ctx, '长头公开.md')).toBe(false);
  });

  it('frontmatter 大到读不完时按私密处理，而不是放行', async () => {
    const filler = 'x'.repeat(300 * 1024);
    const { ctx } = contextWith({ '超长.md': `---\nnote: ${filler}\n` });
    expect(await isPrivatePath(ctx, '超长.md')).toBe(true);
  });

  it('符号链接指向笔记库外时按私密处理', async () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), 'zz-priv-out-'));
    roots.push(outside);
    writeFileSync(path.join(outside, '外部.md'), '# 外部公开内容');
    const { ctx, root } = contextWith({});
    symlinkSync(path.join(outside, '外部.md'), path.join(root, '链接.md'));
    expect(await isPrivatePath(ctx, '链接.md')).toBe(true);
  });

  it('同一次调用里相同路径只读一次磁盘（缓存生效）', async () => {
    const { ctx, root } = contextWith({ '甲.md': '---\nmcp: false\n---\n' });
    const cache = new Map<string, boolean>();
    expect(await isPrivatePath(ctx, '甲.md', cache)).toBe(true);
    // 改成公开：缓存里的结论保持不变，证明第二次没有再读盘。
    writeFileSync(path.join(root, '甲.md'), '# 公开');
    expect(await isPrivatePath(ctx, '甲.md', cache)).toBe(true);
    expect(await isPrivatePath(ctx, '甲.md')).toBe(false);
  });
});
