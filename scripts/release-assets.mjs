/** CI 安装包直接进入 Release 草稿，不占 Actions artifact 存储。 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const runGh = (args) => execFileSync('gh', args, { encoding: 'utf8' });

export function releaseContext(env, version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('发布版本必须为 x.y.z。');
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? '')) {
    throw new Error('缺少有效的 GITHUB_REPOSITORY。');
  }
  if (!/^[a-f\d]{40}$/i.test(env.GITHUB_SHA ?? '')) throw new Error('缺少本次提交 SHA。');
  const verifyTag = env.GITHUB_REF?.startsWith('refs/tags/v') === true;
  if (
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' &&
    !(env.GITHUB_EVENT_NAME === 'push' && verifyTag)
  ) {
    throw new Error('只有版本 tag 或手动运行可以上传安装包。');
  }
  if (verifyTag && env.GITHUB_REF !== `refs/tags/v${version}`) {
    throw new Error('Release tag 必须与 package.json 版本一致。');
  }
  if (!verifyTag && !/^\d+$/.test(env.GITHUB_RUN_ID ?? '')) throw new Error('缺少 run id。');
  const tag = verifyTag ? `v${version}` : `build-${env.GITHUB_RUN_ID}`;
  if (env.RELEASE_TAG && env.RELEASE_TAG !== tag) throw new Error('Release tag 与准备任务不一致。');
  return { repo: env.GITHUB_REPOSITORY, tag, sha: env.GITHUB_SHA, version, verifyTag };
}

function findRelease(context, gh) {
  // 列表接口包含有写权限的草稿；请求失败必须原样失败，不能当作「不存在」。
  const output = gh([
    'api',
    '--paginate',
    `repos/${context.repo}/releases?per_page=100`,
    // 在 gh 输出前筛选，避免历史 Release 的正文与资产撑爆 Node 的输出缓冲。
    '--jq',
    `.[] | select(.tag_name == ${JSON.stringify(context.tag)}) | {id, tag_name, draft, assets: [.assets[] | {name}]} | tojson`,
  ]);
  // --paginate 的每一页分别执行筛选；tojson 保证每条匹配记录独占一行。
  const matches =
    output.trim() === ''
      ? []
      : output
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
  if (matches.length > 1) throw new Error('同一 tag 存在多个 Release，请先处理重复草稿。');
  const release = matches[0];
  if (release && release.draft !== true) throw new Error('Refusing to replace a published release');
  return release;
}

function requireDraft(context, gh) {
  const release = findRelease(context, gh);
  if (!release) throw new Error('缺少 Release 草稿，请先运行准备任务。');
  return release;
}

export function prepareDraft(context, gh = runGh) {
  const existing = findRelease(context, gh);
  if (!existing) {
    gh([
      'release',
      'create',
      context.tag,
      '--repo',
      context.repo,
      '--draft',
      '--title',
      `知周AI笔记 ${context.tag}`,
      '--generate-notes',
      ...(context.verifyTag ? ['--verify-tag'] : ['--target', context.sha]),
    ]);
  } else {
    invalidateChecksums(context, existing, gh);
  }
  return context.tag;
}

function invalidateChecksums(context, release, gh) {
  if (!release.assets.some((asset) => asset.name === 'SHA256SUMS.txt')) return;
  try {
    gh(['release', 'delete-asset', context.tag, 'SHA256SUMS.txt', '--yes', '--repo', context.repo]);
  } catch (error) {
    // 另一个矩阵任务可能已经删除它；只有确认清单已不存在时才能继续。
    const current = requireDraft(context, gh);
    if (current.assets.some((asset) => asset.name === 'SHA256SUMS.txt')) throw error;
  }
}

function installerNames(version, platform, arch) {
  if (!(
    (platform === 'mac' && ['arm64', 'x64'].includes(arch)) ||
    (platform === 'win' && arch === 'x64')
  )) {
    throw new Error('不支持的安装包平台或架构。');
  }
  return (platform === 'mac' ? ['dmg', 'zip'] : ['exe']).map(
    (ext) => `zznote-${version}-${platform}-${arch}.${ext}`,
  );
}

export function uploadInstallers(context, platform, arch, directory, gh = runGh) {
  const release = requireDraft(context, gh);
  const files = installerNames(context.version, platform, arch).map((name) =>
    path.join(directory, name),
  );
  for (const file of files) {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size === 0)
      throw new Error('安装包缺失或为空：' + path.basename(file));
  }
  // 单独重跑构建任务不会重跑准备任务，也必须让旧校验和先失效。
  invalidateChecksums(context, release, gh);
  gh(['release', 'upload', context.tag, ...files, '--repo', context.repo, '--clobber']);
}

export async function finalizeDraft(context, directory, gh = runGh) {
  const release = requireDraft(context, gh);
  const names = [
    ...installerNames(context.version, 'win', 'x64'),
    ...installerNames(context.version, 'mac', 'arm64'),
    ...installerNames(context.version, 'mac', 'x64'),
  ].sort();
  const missing = names.filter((name) => !release.assets.some((asset) => asset.name === name));
  if (missing.length > 0) throw new Error('Release 缺少安装包：' + missing.join(', '));
  await mkdir(directory, { recursive: true });
  gh([
    'release',
    'download',
    context.tag,
    '--repo',
    context.repo,
    '--dir',
    directory,
    '--clobber',
    ...names.flatMap((name) => ['--pattern', name]),
  ]);
  const lines = [];
  for (const name of names) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path.join(directory, name))) hash.update(chunk);
    lines.push(`${hash.digest('hex')}  ${name}\n`);
  }
  const checksum = path.join(directory, 'SHA256SUMS.txt');
  await writeFile(checksum, lines.join(''));
  // 下载与计算可能耗时，上传前再次确认仍是草稿。
  requireDraft(context, gh);
  gh(['release', 'upload', context.tag, checksum, '--repo', context.repo, '--clobber']);
}

async function main() {
  const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
  const context = releaseContext(process.env, version);
  const [command, platform, arch] = process.argv.slice(2);
  if (command === 'prepare') {
    const tag = prepareDraft(context);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
    console.log(`Release 草稿已准备：${tag}`);
  } else if (command === 'upload') {
    uploadInstallers(context, platform, arch, path.join(root, 'apps/desktop/release'));
  } else if (command === 'finalize') {
    await finalizeDraft(context, path.join(root, 'release-assets'));
  } else {
    throw new Error('用法：release-assets.mjs prepare | upload <mac|win> <arch> | finalize');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('[release-assets] ' + error.message);
    process.exitCode = 1;
  });
}
