import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { hasAgentCommandSandbox, runAgentCommand } from '../src/main/agent-command';
import { AgentWorkspace, removeConversationWorkspace } from '../src/main/agent-workspace';

async function fixture(
  run: (workspace: AgentWorkspace, parent: string, id: string) => Promise<void>,
) {
  const parent = await mkdtemp(path.join(tmpdir(), 'zznote-agent-workspace-'));
  const id = randomUUID();
  try {
    await run(new AgentWorkspace(parent, id, randomUUID()), parent, id);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

it('creates drafts without overwriting and edits one exact match at the expected revision', async () => {
  await fixture(async (workspace) => {
    await workspace.mkdir('drafts');
    const first = await workspace.create('drafts/report.md', '正文。');
    await expect(workspace.create(first.path, '覆盖')).rejects.toMatchObject({ code: 'EEXIST' });
    const edited = await workspace.edit(first.path, first.version, '正文', '报告');
    await expect(workspace.edit(first.path, first.version, '报告', '覆盖')).rejects.toThrow('版本');
    expect(edited.version).not.toBe(first.version);
    expect(await workspace.read(first.path)).toBe('报告。');
    expect((await workspace.list('drafts', 0)).entries).toEqual([
      { kind: 'file', path: first.path },
    ]);
  });
});

it('prevents task escape and removes conversation-owned drafts and published output', async () => {
  await fixture(async (workspace, parent, conversationId) => {
    const outside = path.join(parent, 'private.md');
    const root = await workspace.root();
    await writeFile(outside, '外部内容');
    await expect(workspace.create('../escape.md', '越权')).rejects.toThrow();
    if (process.platform !== 'win32') {
      await symlink(outside, path.join(root, 'redirect.md'));
      await expect(workspace.read('redirect.md')).rejects.toThrow();
      await expect(workspace.create('redirect.md', '越权')).rejects.toThrow();
    }

    const id = randomUUID();
    const data = Buffer.from('<html>报告</html>');
    const output = await workspace.publish(id, '报告.html', data);
    expect(await workspace.publish(id, '报告.html', data)).toEqual(output);
    expect(await readFile(path.join(root, output.path))).toEqual(data);
    await expect(workspace.publish(id, '报告.html', Buffer.from('别的内容'))).rejects.toThrow();

    await removeConversationWorkspace(parent, conversationId);
    await expect(readFile(path.join(root, output.path))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(outside, 'utf8')).toBe('外部内容');
  });
});

it.skipIf(process.platform !== 'darwin')(
  'enforces OS-level command isolation when available',
  async (context) => {
    if (!(await hasAgentCommandSandbox())) return context.skip();
    await fixture(async (workspace, parent) => {
      const outside = path.join(parent, 'private.md');
      await writeFile(outside, '外部内容');
      await workspace.create('input.txt', 'B\nA\n');
      const root = await workspace.root();
      const signal = new AbortController().signal;
      expect(await runAgentCommand(root, 'sort', ['input.txt'], signal)).toBe('A\nB\n');
      await expect(runAgentCommand(root, 'cat', [outside], signal)).rejects.toThrow();
      await expect(
        runAgentCommand(root, 'sort', ['-o', 'side-effect.txt', 'input.txt'], signal),
      ).rejects.toThrow();
      await expect(workspace.read('side-effect.txt')).rejects.toMatchObject({ code: 'ENOENT' });
    });
  },
);
