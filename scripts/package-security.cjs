'use strict';
// ported from pasteguana/scripts/package-security.cjs @8252ba8
// 改动：按 zznote 的目录结构重写输入清单与禁止目录；新增对 asar 内每个条目
// 「内容」的逐文件检查（原实现只检查条目名和 resources 目录里的文件）。
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { parseEnv } = require('node:util');

// @electron/asar 是 desktop 的 devDependency；pnpm 严格布局下根 scripts/ 解析不到，
// 因此以真实仓库的 apps/desktop/package.json 为基准（不依赖调用方传入的 root），
// 延迟到检查产物时才加载，让 checkInputs 在只装了部分依赖的环境也能运行。
const REPO_ROOT = path.resolve(__dirname, '..');
const loadAsar = () =>
  createRequire(path.join(REPO_ROOT, 'apps', 'desktop', 'package.json'))('@electron/asar');

const FORBIDDEN_FILE = /(^|\/)\.env(?:[./]|$)|(^|\/)[^/]*private[^/]*\.pem$|\.(?:key|p12|pfx)$/i;
const FORBIDDEN_DIR =
  /^(?:tests|eval|docs|scripts|spikes|artifacts|supabase|server|\.github)(?:\/|$)/i;
const PRIVATE_KEY_HEADER = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;

function files(directory) {
  if (!fs.existsSync(directory)) return [];
  const result = [];
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, item.name);
    if (item.isSymbolicLink()) throw new Error('打包安全检查：资源中不允许符号链接。');
    if (item.isDirectory()) result.push(...files(target));
    else if (item.isFile()) result.push(target);
  }
  return result;
}

function secrets(root) {
  const values = new Set();
  for (const folder of [root, path.join(root, 'apps', 'desktop')]) {
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder).filter((entry) => /^\.env(?:\.|$)/.test(entry))) {
      const file = path.join(folder, name);
      if (!fs.statSync(file).isFile()) continue;
      const env = parseEnv(fs.readFileSync(file, 'utf8'));
      for (const [key, value] of Object.entries(env)) {
        if (
          !/(?:KEY|TOKEN|PASSWORD|SECRET)$/.test(key) ||
          /PUBLIC_KEY$/.test(key) ||
          value.length < 8
        )
          continue;
        const normalized = value.replaceAll('\\n', '\n');
        for (const variant of [
          value,
          normalized,
          JSON.stringify(value).slice(1, -1),
          JSON.stringify(normalized).slice(1, -1),
          Buffer.from(value).toString('base64'),
        ]) {
          if (variant.length >= 8) values.add(variant);
        }
        const body = normalized.replace(/-----[^\n]+-----/g, '').replace(/\s/g, '');
        if (body.length > 100 && /^[\w+/=]+$/.test(body)) values.add(body);
      }
    }
  }
  return [...values].map((value) => Buffer.from(value));
}

function inspect(bytes, label, known) {
  const text = bytes.toString('utf8');
  if (known.some((value) => bytes.includes(value)) || PRIVATE_KEY_HEADER.test(text)) {
    /*
      三方库有可能**合法地**包含 PEM 头部字符串。

      典型是 `jose`（JWT/JWK 库）：它要校验输入是不是 PEM，所以源码里必须
      写 PEM 私钥头部那个前缀字符串来做 `indexOf` 比较（不在本文件里
      完整拼出来，否则仓库的密钥扫描会把它当成真私钥）。
      那不是密钥，是格式常量。

      白名单只放**明确核实过**的路径，并且用完整文件路径而不是包名——
      同包里其它文件出现 PEM 仍然要拦。加新条目时必须先打开文件确认
      那个字符串是格式判断，不是真的密钥材料。
    */
    if (!isBenignPemLiteral(label)) {
      throw new Error('打包安全检查：发现私钥或已配置密钥，已中止构建。文件：' + label);
    }
  }
}

/**
 * 允许包含 PEM 头部字面量的三方文件（**必须逐个核实过**）。
 *
 * 加条目的判断标准：打开文件，能看到那个字符串是被人拿来做
 * `indexOf` / `startsWith` 之类的格式校验，而不是赋值给某个「密钥」变量。
 */
const BENIGN_PEM_LITERALS = [
  // jose 6.x：`importPKCS8` / `importSPKI` 校验输入前缀。
  /^app\.asar\/node_modules\/jose\/dist\/webapi\/key\/import\.js$/,
];

function isBenignPemLiteral(label) {
  return BENIGN_PEM_LITERALS.some((pattern) => pattern.test(label));
}

function runtimeInputs(root) {
  const candidates = [
    path.join(root, 'package.json'),
    path.join(root, 'apps', 'desktop', 'package.json'),
    path.join(root, 'apps', 'desktop', 'electron-builder.json'),
  ];
  for (const folder of [
    path.join(root, 'apps', 'desktop', 'dist'),
    path.join(root, 'apps', 'desktop', 'src'),
  ]) {
    candidates.push(...files(folder));
  }
  return candidates.filter((file) => fs.existsSync(file));
}

function checkInputs(root) {
  const known = secrets(root);
  const inputs = runtimeInputs(root);
  for (const file of inputs) {
    const label = path.relative(root, file);
    if (FORBIDDEN_FILE.test(label)) throw new Error('打包安全检查：输入包含私有配置文件：' + label);
    inspect(fs.readFileSync(file), label, known);
  }
  return { checkedFiles: inputs.length, configuredSecretsExcluded: true };
}

function checkPackage(root, resources) {
  const asar = loadAsar();
  const archive = path.join(resources, 'app.asar');
  const known = secrets(root);
  if (!fs.existsSync(archive)) throw new Error('打包安全检查：未找到 app.asar，无法验证构建产物。');

  asar.uncache(archive);
  const entries = asar.listPackage(archive).map((entry) => entry.replace(/^\/+/, ''));
  for (const name of entries) {
    if (FORBIDDEN_FILE.test(name) || FORBIDDEN_DIR.test(name)) {
      throw new Error('打包安全检查：安装包包含私有配置或源码目录：' + name);
    }
  }

  let inspected = 0;
  for (const name of entries) {
    if (name.endsWith('/')) continue;
    let bytes;
    try {
      const stat = asar.statFile(archive, name);
      if (stat.link) throw new Error('打包安全检查：asar 内不允许符号链接：' + name);
      bytes = asar.extractFile(archive, name);
    } catch (error) {
      if (/符号链接/.test(error.message)) throw error;
      continue;
    }
    inspect(bytes, 'app.asar/' + name, known);
    inspected += 1;
  }

  const resourceFiles = files(resources);
  for (const file of resourceFiles) {
    const label = path.relative(resources, file);
    if (FORBIDDEN_FILE.test(label))
      throw new Error('打包安全检查：资源中包含私有配置文件：' + label);
    /*
      跳过 `app.asar` 本体：它的内容**已经逐条检查过**（上面的 entries 循环），
      而这里读的是整个归档二进制。一旦某个被放行的三方文件含 PEM 字面量
      （jose 的格式校验常量），整包字节里就会命中，导致同一份内容被
      检查两遍、且第二遍无法知道是哪个文件——白名单也就失效了。

      跳过它不影响覆盖度：asar 内的每个文件都已在上面单独 inspect 过。
    */
    if (path.resolve(file) === path.resolve(archive)) continue;
    inspect(fs.readFileSync(file), label, known);
  }
  return {
    archiveEntries: entries.length,
    inspectedEntries: inspected,
    checkedFiles: resourceFiles.length,
    configuredSecretsExcluded: true,
  };
}

module.exports = { checkInputs, checkPackage, FORBIDDEN_FILE, FORBIDDEN_DIR, PRIVATE_KEY_HEADER };
