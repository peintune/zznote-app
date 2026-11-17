'use strict';
/**
 * macOS 公证脚本（REL-01）。
 *
 * 为什么在 electron-builder 之外单独跑公证：
 * electron-builder 的 `notarize: true` 会让公证失败**导致整个打包失败**，
 * 于是「签名成功但公证凭据过期」时连包都拿不到。分开跑的好处：
 * 签名产物先落盘，公证失败只让「可分发性」降级，包还在（用户可手动右键打开）。
 *
 * 用法（CI 里由 workflow 调用，凭据从 Secrets 注入环境变量）：
 *   APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=... APPLE_TEAM_ID=... \
 *     node scripts/notarize.cjs
 *
 * 找不到 .app 时**报错退出**（而不是静默跳过）——静默跳过会让「公证步骤
 * 一直在跑但什么也没做」成为长期无人发现的问题。
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const RELEASE = path.join(ROOT, 'apps/desktop/release');

/** 递归找第一个 .app。 */
function findApp(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.endsWith('.app')) return full;
      const nested = findApp(full);
      if (nested) return nested;
    }
  }
  return null;
}

function run(command, args, options = {}) {
  process.stdout.write(`$ ${command} ${args.join(' ')}\n`);
  return execFileSync(command, args, { encoding: 'utf8', stdio: 'inherit', ...options });
}

const appleId = process.env.APPLE_ID ?? '';
const password = process.env.APPLE_APP_SPECIFIC_PASSWORD ?? '';
const teamId = process.env.APPLE_TEAM_ID ?? '';

if (!appleId || !password || !teamId) {
  process.stderr.write('缺少公证凭据（APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID）\n');
  process.exit(2);
}

const app = findApp(RELEASE);
if (!app) {
  process.stderr.write(`在 ${RELEASE} 里没有找到 .app 产物，无法公证\n`);
  process.exit(1);
}
process.stdout.write(`公证目标：${app}\n`);

// 先确认签名存在——未签名的包公证必然失败，提前给出明确原因。
try {
  run('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' });
} catch (error) {
  process.stderr.write('产物没有有效签名，先签名再公证。codesign 输出：\n');
  process.stderr.write(String(error.stdout ?? '') + String(error.stderr ?? ''));
  process.exit(1);
}

// 打包成 zip 提交（notarytool 只接受 zip/dmg/pkg）。
const zip = path.join(RELEASE, 'notarize-submit.zip');
run('ditto', ['-c', '-k', '--keepParent', app, zip]);

try {
  run('xcrun', [
    'notarytool',
    'submit',
    zip,
    '--apple-id',
    appleId,
    '--password',
    password,
    '--team-id',
    teamId,
    '--wait',
    '--timeout',
    '30m',
  ]);
} catch {
  process.stderr.write('公证失败。可用 `xcrun notarytool log <submission-id>` 查原因。\n');
  process.exit(1);
}

// 公证通过后 stapler 把凭据钉到 app 上，离线首次打开才不会触发 Gatekeeper 提示。
run('xcrun', ['stapler', 'staple', app]);
run('xcrun', ['stapler', 'validate', app]);
fs.rmSync(zip, { force: true });
process.stdout.write('公证与 stapler 完成。\n');
