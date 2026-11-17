/**
 * MCP stdio 冒烟（MCP-01）。
 *
 * 起真实的打包产物（`dist/mcp/zznote-mcp.cjs`）并通过 stdio 走完整 JSON-RPC。
 * 这一层能验证单测覆盖不到的东西：**打包产物能否独立启动**、argv 解析、stdout 是否干净。
 *
 * 用法：`node packages/mcp/smoke.mjs [vaultPath]`
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const bundle = path.resolve('apps/desktop/dist/mcp/zznote-mcp.cjs');

const ownTemp = !process.argv[2];
const vault = process.argv[2] ?? mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-smoke-'));
if (ownTemp) {
  mkdirSync(vault, { recursive: true });
  writeFileSync(path.join(vault, 'a.md'), '# 测试笔记\n\n智慧芽专利检索系统支持 BM25。\n');
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [bundle, '--vault', vault],
  stderr: 'pipe',
});

const client = new Client({ name: 'smoke', version: '1.0.0' });

try {
  await client.connect(transport);

  const tools = await client.listTools();
  console.log('工具：', tools.tools.map((item) => item.name).join(', '));

  const search = await client.callTool({ name: 'search_notes', arguments: { query: '专利检索' } });
  console.log('搜索：', String(search.content?.[0]?.text ?? '').slice(0, 200));

  const read = await client.callTool({ name: 'read_note', arguments: { path: 'a.md' } });
  console.log('读取：', String(read.content?.[0]?.text ?? '').slice(0, 120));

  const denied = await client.callTool({ name: 'read_note', arguments: { path: '../outside.md' } });
  console.log('越界被拒：', denied.isError === true);

  const listed = await client.callTool({ name: 'list_tags', arguments: {} });
  console.log('标签：', String(listed.content?.[0]?.text ?? '').slice(0, 120));
} finally {
  await client.close();
  if (ownTemp) rmSync(vault, { recursive: true, force: true });
}
