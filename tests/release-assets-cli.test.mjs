/** 真实 gh CLI 的分页与筛选兼容性；只访问本机假 API。 */
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

import { prepareDraft, releaseContext } from '../scripts/release-assets.mjs';

const hasGh = spawnSync('gh', ['--version']).status === 0;

it.skipIf(!hasGh)('真实 gh 从超过缓冲上限的多页历史中只输出目标草稿', async () => {
  const context = releaseContext(
    {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/tags/v1.2.3',
      GITHUB_REPOSITORY: 'owner/repo',
      GITHUB_SHA: 'a'.repeat(40),
    },
    '1.2.3',
  );
  let command;
  prepareDraft(context, (args) => {
    if (args[0] === 'api') command = args;
    return '';
  });
  const target = {
    id: 7,
    tag_name: 'v1.2.3',
    draft: true,
    assets: [{ name: 'installer.exe', size: 3 }],
  };
  let requests = 0;
  const server = createServer((req, res) => {
    requests += 1;
    res.setHeader('Content-Type', 'application/json');
    if (new URL(req.url, 'http://127.0.0.1').searchParams.get('page') === '1') {
      res.setHeader(
        'Link',
        `<http://127.0.0.1:${server.address().port}/releases?page=2>; rel="next"`,
      );
      res.end(JSON.stringify([{ tag_name: 'old', body: 'x'.repeat(2 * 1024 * 1024), assets: [] }]));
    } else {
      res.end(JSON.stringify([target]));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const endpoint = command.findIndex((arg) => arg.startsWith('repos/'));
    assert.ok(endpoint >= 0);
    command[endpoint] = `http://127.0.0.1:${server.address().port}/releases?page=1`;
    const { stdout } = await promisify(execFile)('gh', command, {
      env: { ...process.env, GH_TOKEN: 'test' },
      maxBuffer: 1024 * 1024,
    });
    expect(requests).toBe(2);
    expect(JSON.parse(stdout.trim())).toEqual({
      id: 7,
      tag_name: 'v1.2.3',
      draft: true,
      assets: [{ name: 'installer.exe' }],
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
