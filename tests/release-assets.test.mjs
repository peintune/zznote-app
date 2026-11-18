import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  finalizeDraft,
  prepareDraft,
  releaseContext,
  uploadInstallers,
} from '../scripts/release-assets.mjs';

const env = {
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/tags/v1.2.3',
  GITHUB_REF_NAME: 'v1.2.3',
  GITHUB_REPOSITORY: 'owner/zznote',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_RUN_ID: '123',
};
const context = () => releaseContext(env, '1.2.3');
const workdirs = [];
const temp = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-release-assets-'));
  workdirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of workdirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** gh 边界的内存远程仓库；文件仍通过真实文件系统上传/下载。 */
function repository(draft = true) {
  const files = new Map();
  const releases = [{ id: 1, tag_name: 'v1.2.3', draft, assets: [] }];
  const gh = (args) => {
    if (args[0] === 'api') {
      return releases
        .map((release) => ({
          ...release,
          assets: [...files].map(([name, bytes]) => ({ name, size: bytes.length })),
        }))
        .filter(
          (release) =>
            release.tag_name === args[args.indexOf('--jq') + 1].match(/tag_name == "([^"]+)"/)[1],
        )
        .map((release) => JSON.stringify(release))
        .join('\n');
    }
    const [, command, tag, ...rest] = args;
    if (command === 'create') {
      releases.push({
        id: 2,
        tag_name: tag,
        draft: rest.includes('--draft'),
        assets: [],
        ...(rest.includes('--target')
          ? { target_commitish: rest[rest.indexOf('--target') + 1] }
          : {}),
      });
    } else if (command === 'upload') {
      for (const file of rest.slice(0, rest.indexOf('--repo'))) {
        files.set(path.basename(file), readFileSync(file));
      }
    } else if (command === 'delete-asset') {
      files.delete(rest[0]);
    } else if (command === 'download') {
      const dir = rest[rest.indexOf('--dir') + 1];
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === '--pattern') {
          const name = rest[i + 1];
          writeFileSync(path.join(dir, name), files.get(name));
        }
      }
    } else {
      throw new Error(`Unexpected gh command: ${command}`);
    }
    return '';
  };
  return { gh, files, releases };
}

const installers = [
  'zznote-1.2.3-win-x64.exe',
  'zznote-1.2.3-mac-arm64.dmg',
  'zznote-1.2.3-mac-arm64.zip',
  'zznote-1.2.3-mac-x64.dmg',
  'zznote-1.2.3-mac-x64.zip',
];

describe('Release 草稿传输', () => {
  it('版本 tag 必须匹配版本，手动分支构建使用独立预览 tag', () => {
    expect(context().tag).toBe('v1.2.3');
    expect(() => releaseContext(env, '9.9.9')).toThrow(/版本/);
    expect(() => releaseContext({ ...env, GITHUB_EVENT_NAME: 'pull_request' }, '1.2.3')).toThrow();
    const preview = releaseContext(
      { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main' },
      '1.2.3',
    );
    expect(preview.tag).toBe('build-123');
    expect(preview.sha).toBe('a'.repeat(40));
    expect(preview.verifyTag).toBe(false);
  });

  it('不存在时创建草稿，重跑复用草稿并撤下过期校验和', () => {
    const remote = repository();
    remote.releases.length = 0;
    prepareDraft(context(), remote.gh);
    expect(remote.releases).toEqual([{ id: 2, tag_name: 'v1.2.3', draft: true, assets: [] }]);
    remote.files.set('SHA256SUMS.txt', Buffer.from('old checksums'));
    prepareDraft(context(), remote.gh);
    expect(remote.releases).toHaveLength(1);
    expect(remote.files.has('SHA256SUMS.txt')).toBe(false);
  });

  it('查询 API 失败时停止，不把权限或网络错误当作草稿不存在', () => {
    expect(() =>
      prepareDraft(context(), () => {
        throw new Error('HTTP 403');
      }),
    ).toThrow('HTTP 403');
  });

  it('手动分支构建的预览草稿固定在本次提交', () => {
    const remote = repository();
    const preview = releaseContext(
      { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/feature' },
      '1.2.3',
    );
    prepareDraft(preview, remote.gh);
    expect(remote.releases.find((release) => release.tag_name === 'build-123')).toMatchObject({
      draft: true,
      target_commitish: env.GITHUB_SHA,
    });
  });

  it('每个平台只上传自身必需安装包，同名重跑替换草稿文件', () => {
    const remote = repository();
    const directory = temp();
    for (const name of installers) writeFileSync(path.join(directory, name), name);
    uploadInstallers(context(), 'mac', 'arm64', directory, remote.gh);
    expect([...remote.files.keys()]).toEqual(installers.slice(1, 3));
    writeFileSync(path.join(directory, installers[1]), 'replacement');
    uploadInstallers(context(), 'mac', 'arm64', directory, remote.gh);
    expect(remote.files.get(installers[1]).toString()).toBe('replacement');
    expect(remote.files.size).toBe(2);
  });

  it('缺少本地安装包时停止上传', () => {
    const remote = repository();
    const directory = temp();
    writeFileSync(path.join(directory, installers[1]), 'dmg only');
    expect(() => uploadInstallers(context(), 'mac', 'arm64', directory, remote.gh)).toThrow();
    expect(remote.files.size).toBe(0);
  });

  it.each([false, true])('单独重跑上传会先撤下旧校验和（上传失败=%s）', (fails) => {
    const remote = repository();
    const directory = temp();
    writeFileSync(path.join(directory, installers[0]), 'new exe');
    remote.files.set('SHA256SUMS.txt', Buffer.from('stale checksums'));
    const gh = (args) => {
      if (fails && args[1] === 'upload') throw new Error('upload failed');
      return remote.gh(args);
    };
    if (fails) {
      expect(() => uploadInstallers(context(), 'win', 'x64', directory, gh)).toThrow(
        'upload failed',
      );
    } else {
      uploadInstallers(context(), 'win', 'x64', directory, gh);
      expect(remote.files.get(installers[0]).toString()).toBe('new exe');
    }
    expect(remote.files.has('SHA256SUMS.txt')).toBe(false);
  });

  it('并行构建已撤下同一清单时可以继续，仍存在清单的删除错误必须保留', () => {
    const remote = repository();
    const directory = temp();
    writeFileSync(path.join(directory, installers[0]), 'exe');
    remote.files.set('SHA256SUMS.txt', Buffer.from('stale'));
    uploadInstallers(context(), 'win', 'x64', directory, (args) => {
      if (args[1] === 'delete-asset') {
        remote.files.delete('SHA256SUMS.txt');
        throw new Error('HTTP 404: removed by another worker');
      }
      return remote.gh(args);
    });
    expect(remote.files.has(installers[0])).toBe(true);
    remote.files.delete(installers[0]);
    remote.files.set('SHA256SUMS.txt', Buffer.from('stale'));
    expect(() =>
      uploadInstallers(context(), 'win', 'x64', directory, (args) => {
        if (args[1] === 'delete-asset') throw new Error('HTTP 403');
        return remote.gh(args);
      }),
    ).toThrow('HTTP 403');
    expect(remote.files.has(installers[0])).toBe(false);
  });

  it('五个安装包齐全时生成可独立核验的 SHA256SUMS 并上传', async () => {
    const remote = repository();
    for (const name of installers) remote.files.set(name, Buffer.from(`bytes:${name}`));
    await finalizeDraft(context(), temp(), remote.gh);
    const lines = remote.files.get('SHA256SUMS.txt').toString().trim().split('\n');
    expect(lines).toHaveLength(5);
    const hashed = [];
    for (const line of lines) {
      const [digest, name] = line.split('  ');
      expect(digest).toBe(createHash('sha256').update(remote.files.get(name)).digest('hex'));
      hashed.push(name);
    }
    expect(hashed.sort()).toEqual([...installers].sort());
  });

  it('部分平台未上传时不生成完整校验和', async () => {
    const remote = repository();
    remote.files.set(installers[0], Buffer.from('exe'));
    await expect(finalizeDraft(context(), temp(), remote.gh)).rejects.toThrow(/缺少/);
    expect(remote.files.has('SHA256SUMS.txt')).toBe(false);
  });

  it('校验和计算期间草稿被人工发布时拒绝最后上传', async () => {
    const remote = repository();
    for (const name of installers) remote.files.set(name, Buffer.from(name));
    const gh = (args) => {
      const result = remote.gh(args);
      if (args[1] === 'download') remote.releases[0].draft = false;
      return result;
    };
    await expect(finalizeDraft(context(), temp(), gh)).rejects.toThrow(/published release/);
    expect(remote.files.has('SHA256SUMS.txt')).toBe(false);
  });

  it('已发布版本在准备、上传和汇总时都被拒绝', async () => {
    const remote = repository(false);
    expect(() => prepareDraft(context(), remote.gh)).toThrow(/published release/);
    expect(() => uploadInstallers(context(), 'win', 'x64', temp(), remote.gh)).toThrow(
      /published release/,
    );
    await expect(finalizeDraft(context(), temp(), remote.gh)).rejects.toThrow(/published release/);
    expect(remote.files.size).toBe(0);
  });
});
