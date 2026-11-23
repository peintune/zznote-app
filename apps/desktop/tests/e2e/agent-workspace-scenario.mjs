import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const workspaceQuestion = '星桥计划总结成html';

export function assertBudgetToolInventory(requests) {
  assert.equal(requests.length, 12);
  for (const request of requests) assert.deepEqual(request.names, requests[0].names);
}

export function assertHostToolInventory(names) {
  for (const name of [
    'search_notes',
    'read_document',
    'workspace_write_file',
    'plan_changes',
    'render_document',
    'publish_artifact',
  ]) {
    assert.ok(names.includes(name), name);
  }
}

export function workspaceExportResponse(observations, system, tool) {
  const result = observations.length ? JSON.parse(observations.at(-1).content) : {};
  switch (observations.length) {
    case 0:
      return { call: tool('search_notes', { query: '星桥计划' }) };
    case 1:
      return { call: tool('declare_artifact', { formats: ['html'] }) };
    case 2:
      if (!system.includes('用户要求的文件还未生成'))
        return { text: '我已整理好摘要。是否需要生成 HTML？' };
      return {
        call: tool('workspace_write_file', {
          path: '草稿.md',
          content: '星桥计划已完成检查 [1]。',
        }),
      };
    case 3:
      assert.ok(result.version);
      return { call: tool('workspace_read_file', { path: '草稿.md' }) };
    case 4:
      assert.match(result.content, /完成检查/);
      return {
        call: tool('workspace_edit_file', {
          path: '草稿.md',
          version: result.version,
          before: '完成检查',
          after: '完成三项检查',
        }),
      };
    case 5:
      return {
        call: tool('render_document', {
          title: '星桥计划摘要',
          draftPath: '草稿.md',
          formats: ['html'],
        }),
      };
    case 6:
      assert.equal(result.formats[0].status, 'ready');
      return { call: tool('publish_artifact', { id: result.id, format: 'html' }) };
    case 7:
      assert.equal(result.status, 'published');
      assert.match(result.path, /星桥计划摘要\.html$/);
      return { text: '已生成星桥计划摘要 HTML [1]。' };
    default:
      assert.fail(`Unexpected workspace round ${observations.length}`);
  }
}

export async function verifyWorkspaceExport({ app, ask, last, vault, work }) {
  const destination = path.join(work, 'workspace-export.html');
  await app.app.evaluate(({ dialog }, filename) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
  }, destination);
  await ask(workspaceQuestion, '已生成星桥计划摘要 HTML');
  await last.getByRole('button', { name: '保存 HTML' }).click();
  await last.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
  const html = readFileSync(destination, 'utf8');
  assert.match(html, /完成三项检查/);
  assert.match(html, /本地知识库来源/);
  assert.equal(existsSync(path.join(vault, '草稿.md')), false);
}
