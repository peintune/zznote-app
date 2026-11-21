/**
 * MCP 集成测试的共享夹具（MCP-01）。
 *
 * 抽出来是因为测试拆成了「核心工具」与「读取类工具」两个文件，
 * 而「建临时笔记库 + 起 server/client 对」两边都要用。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Vault } from '@zznote/core';
import { VaultIndexer } from '@zznote/index';

import { createMcpServer } from '../src/server';
import type { McpScope } from '../src/tools';

const roots: string[] = [];

/** 清理本次测试建的全部临时库（每个测试文件的 afterEach 调用）。 */
export function cleanupVaults(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** 建一个临时笔记库并写几篇笔记。 */
export function makeVault(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(files)) {
    const target = path.join(root, relPath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

/** 起一对 server + client，返回 client 与清理函数。 */
export async function connect(root: string, scope?: McpScope) {
  const vault = new Vault(root);
  const indexer = new VaultIndexer({ vaultRoot: root });
  await indexer.reindexAll();

  const server = createMcpServer({
    vault,
    indexer,
    scope: scope ?? { include: [], exclude: [], readonly: true },
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    client,
    async close() {
      await client.close();
      await server.close();
      indexer.close();
    },
  };
}

/** 取工具结果的纯文本。 */
export function textOf(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.map((item) => item.text ?? '').join('');
}

// ── 笔记级隐私（MCP-03）的共享夹具 ──

/** 私密笔记里出现的所有标识；任何工具的输出都不允许带出其中任何一个。 */
export const SECRETS = [
  'SECRET_FILE',
  '秘密标题XYZ',
  '秘密正文XYZ',
  'secret_only_tag',
  'SECRET_MENTION',
  '秘密提及XYZ',
];

export function expectNoSecret(output: string, where: string): void {
  for (const secret of SECRETS) {
    expect(output, `${where} 泄露了 ${secret}`).not.toContain(secret);
  }
}

export const PRIVATE = [
  '---',
  'mcp: false',
  'tags: [shared_tag, secret_only_tag]',
  '---',
  '# 秘密标题XYZ',
  '',
  '秘密正文XYZ 提到了 公开目标 这个词。见 [[公开目标]]。',
  '',
].join('\n');

export function baseFiles(): Record<string, string> {
  return {
    'SECRET_FILE.md': PRIVATE,
    // 只「提到」公开笔记的标题、没有写成链接：它会落进 get_links 的 mentions，
    // 而不是 backlinks（同时链接又提及的笔记只算已链接）。
    'SECRET_MENTION.md': '---\nmcp: false\n---\n# 秘密提及XYZ\n\n今天又聊到公开目标的事。\n',
    '公开提及.md': '# 公开提及\n\n今天又聊到公开目标的事。\n',
    '公开目标.md': '---\ntags: [shared_tag]\n---\n# 公开目标\n\n公开的内容 关键词ABC。\n',
    '公开邻居.md': '---\ntags: [shared_tag]\n---\n# 公开邻居\n\n别的内容。\n',
    '公开链接.md': '# 公开链接\n\n见 [[公开目标]]。\n',
  };
}
