import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = (name) =>
  path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);

const local = (relative) => path.join(root, relative);

const steps = [
  {
    label: '类型检查 (根 + apps/desktop)',
    command: process.execPath,
    args: [local('scripts/check-types.mjs')],
  },
  {
    label: 'ESLint',
    command: bin('eslint'),
    args: ['.'],
  },
  {
    label: 'Prettier',
    command: bin('prettier'),
    args: ['--check', '**/*.{ts,mjs,cjs,json,yaml,yml}'],
  },
  {
    label: '依赖方向 (dependency-cruiser)',
    command: bin('depcruise'),
    args: ['packages', 'apps', '--config', '.dependency-cruiser.mjs', '--output-type', 'err'],
  },
  {
    label: '文件行数上限',
    command: process.execPath,
    args: [local('scripts/check-file-size.mjs')],
  },
  {
    label: '密钥与私有源凭据扫描',
    command: process.execPath,
    args: [local('scripts/check-secrets.mjs')],
  },
];

const missing = steps
  .filter((step) => !step.command.startsWith(process.execPath) && !existsSync(step.command))
  .map((step) => path.basename(step.command));

if (missing.length > 0) {
  console.error(`[check] 缺少工具：${missing.join(', ')}。请先运行 pnpm i。`);
  process.exit(1);
}

for (const [index, step] of steps.entries()) {
  console.log(`\n[check ${index + 1}/${steps.length}] ${step.label}`);
  const result = spawnSync(step.command, step.args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) {
    console.error(`[check] ${step.label} 启动失败：${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[check] ${step.label} 未通过（exit ${String(result.status)}）。`);
    process.exit(result.status ?? 1);
  }
}

console.log('\n[check] 全部通过。');
