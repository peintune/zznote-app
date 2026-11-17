import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  'release',
  'coverage',
  '.zznote',
]);
const SOURCE_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.mjs', '.cjs', '.js', '.vue']);
const MAX_LINES = 400;
const MAX_VUE_LINES = 300;

const violations = [];
let scanned = 0;

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      continue;
    }
    if (!entry.isFile() || !SOURCE_EXT.has(path.extname(entry.name))) continue;
    const file = path.join(dir, entry.name);
    if (statSync(file).size > 2 * 1024 * 1024) continue;
    const content = readFileSync(file, 'utf8');
    if (content.includes('\u0000')) continue;
    scanned += 1;
    const lines = content.split('\n').length;
    const limit = entry.name.endsWith('.vue') ? MAX_VUE_LINES : MAX_LINES;
    if (lines > limit) {
      violations.push(`${path.relative(root, file)}：${lines} 行 > ${limit} 行`);
    }
  }
}

walk(root);

if (violations.length > 0) {
  console.error('[size] 超过单文件行数上限（AGENTS.md 硬性规则 15）：');
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}

console.log(
  `[size] ${scanned} 个源码文件，均在行数上限内（TS/JS ${MAX_LINES} 行、Vue ${MAX_VUE_LINES} 行）。`,
);
