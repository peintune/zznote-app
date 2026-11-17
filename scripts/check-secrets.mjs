/**
 * 密钥与私有源凭据扫描（AGENTS.md 硬性规则 8、01-architecture.md 安全基线第 9 条）。
 *
 * gitleaks 是 CI 侧的完整扫描器（M0-03 负责在 CI 安装并固定版本）；
 * 本机没有 gitleaks 二进制时，这里始终执行一份内置最小规则集，
 * 保证 `pnpm i && pnpm check` 在干净克隆上不会因缺少系统工具而失败。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SECRET_PATTERNS } from './secret-patterns.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = 'scripts/check-secrets.mjs';
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'release',
  'coverage',
  '.zznote',
]);
const SKIP_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.icns',
  '.pdf',
  '.zip',
  '.gz',
  '.tgz',
  '.dmg',
  '.exe',
  '.msi',
  '.AppImage',
  '.woff',
  '.woff2',
  '.ttf',
]);

function gitFiles() {
  const tracked = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (tracked.status !== 0 || untracked.status !== 0) return null;
  const files = `${tracked.stdout}\n${untracked.stdout}`.split('\n').map((line) => line.trim());
  return [...new Set(files.filter(Boolean))];
}

function walkFiles() {
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        files.push(path.relative(root, path.join(dir, entry.name)));
      }
    }
  }
  walk(root);
  return files;
}

const candidates = gitFiles() ?? walkFiles();
const findings = [];
let scanned = 0;

for (const relative of candidates) {
  if (relative === SELF || relative.startsWith('..')) continue;
  if (SKIP_DIRS.has(relative.split(/[\\/]/)[0] ?? '')) continue;
  if (SKIP_EXT.has(path.extname(relative).toLowerCase())) continue;
  const absolute = path.join(root, relative);
  try {
    if (!statSync(absolute).isFile() || statSync(absolute).size > 2 * 1024 * 1024) continue;
  } catch {
    continue;
  }
  const content = readFileSync(absolute, 'utf8');
  if (content.includes('\u0000')) continue;
  scanned += 1;
  for (const { name, re } of SECRET_PATTERNS) {
    if (re.test(content)) findings.push(`${relative}：疑似${name}`);
  }
}

if (findings.length > 0) {
  console.error('[secrets] 发现疑似密钥或私有源凭据，禁止提交：');
  for (const finding of findings) console.error(`  - ${finding}`);
  process.exit(1);
}

const gitleaks = spawnSync('gitleaks', ['version'], { cwd: root, encoding: 'utf8' });
if (gitleaks.error?.code === 'ENOENT') {
  console.log(
    `[secrets] 内置最小规则通过（${scanned} 个文件）；未检测到 gitleaks 二进制，完整扫描由 M0-03 在 CI 提供。`,
  );
} else {
  const scan = spawnSync('gitleaks', ['detect', '--no-banner', '--redact'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (scan.status !== 0) {
    console.error('[secrets] gitleaks 扫描未通过。');
    process.exit(scan.status ?? 1);
  }
  console.log(`[secrets] 内置规则（${scanned} 个文件）与 gitleaks 均通过。`);
}
