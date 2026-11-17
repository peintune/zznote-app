/**
 * 版本号计算与写入。release.sh 与 prepare-release.cjs 共用，便于单测覆盖。
 * 版本是唯一真实来源：根 package.json 与 apps/desktop/package.json 必须一致。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseVersion(text) {
  return VERSION_RE.test(text) ? text.split('.').map(BigInt) : null;
}

export function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
}

export function nextVersion({ current, tags = [], requested = '' }) {
  const currentParts = parseVersion(current);
  if (!currentParts) throw new Error('package.json 必须使用 x.y.z 正式版本号。');
  const tagParts = tags.map((tag) => parseVersion(tag.replace(/^v/, ''))).filter(Boolean);
  const latest = tagParts.reduce(
    (best, value) => (!best || compareVersions(value, best) > 0 ? value : best),
    null,
  );
  if (requested) {
    const next = parseVersion(requested.replace(/^v/, ''));
    if (!next) throw new Error('指定版本必须为 x.y.z，例如 1.1.0。');
    if (compareVersions(next, currentParts) < 0 || (latest && compareVersions(next, latest) <= 0)) {
      throw new Error('指定版本不能低于当前版本，且必须高于已发布标签。');
    }
    return next.join('.');
  }
  const base = latest && compareVersions(latest, currentParts) > 0 ? latest : currentParts;
  return [...base.slice(0, 2), base[2] + 1n].join('.');
}

export function applyVersion(targetRoot, version) {
  if (!parseVersion(version)) throw new Error('版本号不合法：' + version);
  for (const relative of ['package.json', 'apps/desktop/package.json']) {
    const file = path.join(targetRoot, relative);
    const source = readFileSync(file, 'utf8');
    const pkg = JSON.parse(source);
    pkg.version = version;
    writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, argument = ''] = process.argv.slice(2);
  if (command === '--apply') {
    applyVersion(root, argument);
    console.log(`[release] 已写入版本 ${argument}`);
  } else if (command === '--next') {
    const current = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const tags = execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean);
    console.log(nextVersion({ current, tags, requested: argument }));
  } else {
    console.error('用法：node scripts/release-version.mjs --next [版本] | --apply <版本>');
    process.exit(1);
  }
}
