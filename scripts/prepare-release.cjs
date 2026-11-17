'use strict';
// ported from pasteguana/scripts/prepare-release.cjs @8252ba8
// 改动：pasteguana 会写入 config.js（平台公开配置）；zznote 的平台层由 PLT-02 交付，
// 本卡没有需要生成的运行时配置，因此改成「发布前置条件校验」，不写任何文件。
const fs = require('node:fs');
const path = require('node:path');

// 与 scripts/release-version.mjs 的 VERSION_RE 保持一致（CJS 不 require ESM）。
const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function prepareRelease(root, { refType, refName } = {}) {
  const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
  const version = readJson('package.json').version;
  const desktopVersion = readJson('apps/desktop/package.json').version;
  if (!VERSION_RE.test(version)) throw new Error('根 package.json 必须使用 x.y.z 正式版本号。');
  if (desktopVersion !== version)
    throw new Error('apps/desktop/package.json 版本必须与根版本一致。');
  if (refType === 'tag' && refName !== 'v' + version) {
    throw new Error('Release tag 必须与 package.json 版本一致：v' + version);
  }
  for (const required of [
    'pnpm-lock.yaml',
    'apps/desktop/electron-builder.json',
    '.github/workflows/build.yml',
    'scripts/release.sh',
  ]) {
    if (!fs.existsSync(path.join(root, required))) throw new Error('发布必需文件缺失：' + required);
  }
  // 签名配置守卫（REL-01 改造）。
  //
  // 规则从「不允许任何签名配置」变成「**签名配置必须来自环境，不能来自仓库**」：
  // - builder 配置里出现 `cscLink`/`cscKeyPassword`（路径与密码）一律拒绝——
  //   那是把证书路径写进仓库的信号；
  // - `identity` 允许为 null（本地/CI 无证书时 ad-hoc）或字符串（CI 注入）；
  // - `notarize` 允许存在（配置项本身不含机密，凭据走环境变量）。
  //
  // 为什么这样改：M0-03 的守卫是为了「本阶段不签名」，REL-01 之后签名是**目标**
  // 而不是禁止项。但机密的边界必须守住——证书与密码只能经 GitHub Secrets 注入。
  const builder = readJson('apps/desktop/electron-builder.json');
  for (const key of ['cscLink', 'cscKeyPassword']) {
    if (key in builder || key in (builder.mac || {}) || key in (builder.win || {})) {
      throw new Error('证书路径与密码不能写进仓库配置（' + key + '），请用 GitHub Secrets 注入。');
    }
  }
  for (const [scope, config] of [
    ['mac', builder.mac || {}],
    ['win', builder.win || {}],
  ]) {
    const identity = config.identity;
    if (identity !== undefined && identity !== null && typeof identity !== 'string') {
      throw new Error(scope + '.identity 必须是字符串或 null。');
    }
    if (typeof identity === 'string' && identity.trim() === '') {
      throw new Error(scope + '.identity 不能是空字符串（用 null 表示不签名）。');
    }
  }
  // entitlements 文件必须存在（签名时 electron-builder 会读它们，缺失会静默少权限）。
  for (const required of ['build/entitlements.mac.plist', 'build/entitlements.mac.inherit.plist']) {
    if (!fs.existsSync(path.join(root, required))) {
      throw new Error('签名所需的 entitlements 缺失：' + required);
    }
  }
  // 生成运行时发布配置（REL-03 + PLT-03）。
  //
  // 从**环境变量**读，不读仓库文件：这份配置含授权验签公钥与法务页面地址，
  // 前者是安全关键（错了会让验签永远失败）、后者要随官网域名变化，
  // 两者都不该硬编码。缺省时**不生成文件**——运行时读不到就降级
  // （公钥缺失 → 免费版；法务链接缺失 → 不显示），都是安全方向。
  const releaseConfig = buildReleaseConfig(process.env);
  if (releaseConfig !== null) {
    fs.writeFileSync(
      path.join(root, 'apps/desktop/config.release.json'),
      JSON.stringify(releaseConfig, null, 2) + '\n',
    );
  }

  // 打包输入里不能出现 .env、私钥或已配置密钥值。
  const { checkInputs } = require('./package-security.cjs');
  const inputs = checkInputs(root);
  return { version, checkedFiles: inputs.checkedFiles };
}

/**
 * 构造运行时发布配置（全为可选，任一缺失就不写该字段）。
 *
 * 环境变量：
 * - `ZZ_ED25519_PUBLIC_KEY`：授权验签公钥（PEM）
 * - `ZZ_LEGAL_HOME` / `ZZ_LEGAL_PRIVACY` / `ZZ_LEGAL_TERMS` / `ZZ_LEGAL_REFUND`
 */
function buildReleaseConfig(env) {
  const config = {};
  const key = (env.ZZ_ED25519_PUBLIC_KEY ?? '').trim();
  if (key !== '') {
    // 只接受 PEM 公钥：私钥误配进来会是灾难（打包产物里带私钥 = 谁都能签发授权）。
    if (!/^-----BEGIN PUBLIC KEY-----/.test(key)) {
      throw new Error('ZZ_ED25519_PUBLIC_KEY 必须是 PEM 公钥（不能是私钥）。');
    }
    config.ed25519PublicKey = key;
  }
  const legal = {};
  for (const [field, name] of [
    ['home', 'ZZ_LEGAL_HOME'],
    ['privacy', 'ZZ_LEGAL_PRIVACY'],
    ['terms', 'ZZ_LEGAL_TERMS'],
    ['refund', 'ZZ_LEGAL_REFUND'],
  ]) {
    const value = (env[name] ?? '').trim();
    if (value === '') continue;
    if (!/^https:\/\/[^\s]+$/.test(value)) {
      throw new Error(name + ' 必须是 https 地址。');
    }
    legal[field] = value;
  }
  if (Object.keys(legal).length > 0) config.legal = legal;
  return Object.keys(config).length === 0 ? null : config;
}

if (require.main === module) {
  try {
    const root = path.resolve(__dirname, '..');
    const result = prepareRelease(root, {
      refType: process.env.GITHUB_REF_TYPE,
      refName: process.env.GITHUB_REF_NAME,
    });
    console.log(
      `[prepare-release] zznote v${result.version} 发布前置检查通过（${result.checkedFiles} 个输入文件）。`,
    );
  } catch (error) {
    console.error('[prepare-release] ' + error.message);
    process.exitCode = 1;
  }
}
module.exports = { prepareRelease };
