/**
 * M0-03 验收 2 的回归测试：私钥、.env、已配置密钥值、私有目录、符号链接
 * 进入打包产物时必须让构建失败。asar 用真实的 @electron/asar 生成/读取。
 */
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  checkInputs,
  checkPackage,
  FORBIDDEN_FILE,
  FORBIDDEN_DIR,
} = require('../scripts/package-security.cjs');
const asar = createRequire(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/desktop/package.json'),
)('@electron/asar');

// 拼接构造，避免测试源码自身被仓库的密钥扫描规则当成真实私钥。
const FAKE_PRIVATE_KEY = [
  '-----BEGIN ',
  'PRIVATE KEY-----\n',
  'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo='.repeat(3),
  '\n-----END ',
  'PRIVATE KEY-----\n',
].join('');
// 拼接构造：完整 gitleaks 的 generic-api-key 规则会把 `SECRET_VALUE = '...'` 判成泄漏。
const SECRET_VALUE = ['abcdefgh', '12345678'].join('');
/** PEM 头（拼接构造，避免本文件被仓库密钥扫描误判）。 */
const PEM_HEAD = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');

async function withArchive(files, fn) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-package-security-'));
  const resources = path.join(root, 'resources');
  const app = path.join(root, 'app');
  mkdirSync(resources, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(app, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  await asar.createPackage(app, path.join(resources, 'app.asar'));
  try {
    return await fn({ root, resources });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('打包产物安全扫描', () => {
  it('干净的 asar 通过检查，并逐文件核验内容', async () => {
    await withArchive(
      { 'package.json': '{"name":"zznote"}', 'dist/main.cjs': 'console.log(1);' },
      ({ root, resources }) => {
        const result = checkPackage(root, resources);
        expect(result.archiveEntries).toBeGreaterThan(2);
        expect(result.inspectedEntries).toBeGreaterThanOrEqual(2);
        expect(result.configuredSecretsExcluded).toBe(true);
      },
    );
  });

  it('asar 里的假私钥让检查失败（M0-03 验收 2）', async () => {
    await withArchive({ 'dist/fake.pem': FAKE_PRIVATE_KEY }, ({ root, resources }) => {
      expect(() => checkPackage(root, resources)).toThrow(/私钥|私有配置/);
    });
  });

  it('asar 里的 .env 与源码目录让检查失败', async () => {
    await withArchive(
      { '.env': 'PUBLIC_FLAG=1', 'tests/probe.js': 'module.exports = 1;' },
      ({ root, resources }) => {
        expect(() => checkPackage(root, resources)).toThrow(/私有配置或源码目录/);
      },
    );
  });

  it('resources 里的符号链接让检查失败', async () => {
    await withArchive({ 'dist/main.cjs': 'console.log(1);' }, ({ root, resources }) => {
      writeFileSync(path.join(root, 'outside.txt'), 'outside');
      symlinkSync(path.join(root, 'outside.txt'), path.join(resources, 'link.txt'));
      expect(() => checkPackage(root, resources)).toThrow(/符号链接/);
    });
  });

  it('.env 里配置的密钥值出现在 asar 内容中会让检查失败', async () => {
    await withArchive(
      { 'dist/main.cjs': `const key = "${SECRET_VALUE}";` },
      ({ root, resources }) => {
        writeFileSync(path.join(root, '.env'), `ZZ_TEST_SECRET=${SECRET_VALUE}\n`);
        expect(() => checkPackage(root, resources)).toThrow(/已配置密钥|私钥/);
      },
    );
  });

  it('缺少 app.asar 时直接失败，不静默放行', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-package-security-'));
    mkdirSync(path.join(root, 'resources'), { recursive: true });
    try {
      expect(() => checkPackage(root, path.join(root, 'resources'))).toThrow(/未找到 app.asar/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('打包输入安全扫描与禁止规则', () => {
  it('dist 里的私钥内容让输入检查失败', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-package-security-'));
    mkdirSync(path.join(root, 'apps/desktop/dist'), { recursive: true });
    writeFileSync(path.join(root, 'apps/desktop/dist/leak.cjs'), FAKE_PRIVATE_KEY);
    try {
      expect(() => checkInputs(root)).toThrow(/私钥|已配置密钥/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('dist 里出现 .env 或 .key 文件让输入检查失败', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-package-security-'));
    mkdirSync(path.join(root, 'apps/desktop/dist'), { recursive: true });
    writeFileSync(path.join(root, 'apps/desktop/dist/service.key'), 'placeholder');
    try {
      expect(() => checkInputs(root)).toThrow(/私有配置文件/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('禁止规则覆盖 .env、私钥、测试与文档目录，但放行正常产物', () => {
    expect(FORBIDDEN_FILE.test('.env')).toBe(true);
    expect(FORBIDDEN_FILE.test('nested/.env.production')).toBe(true);
    expect(FORBIDDEN_FILE.test('config/server-private.pem')).toBe(true);
    expect(FORBIDDEN_FILE.test('config/signing.key')).toBe(true);
    expect(FORBIDDEN_DIR.test('tests/probe.js')).toBe(true);
    expect(FORBIDDEN_DIR.test('docs/handbook/01.md')).toBe(true);
    expect(FORBIDDEN_FILE.test('dist/main/index.cjs')).toBe(false);
    expect(FORBIDDEN_DIR.test('dist/main/index.cjs')).toBe(false);
  });
  it('三方库合法包含 PEM 头部时放行（jose 的格式校验常量）', async () => {
    /*
      真实踩到的误报：`jose` 要校验输入是不是 PEM，源码里必须写 PEM
      私钥头部那个前缀来做 indexOf 比较。那不是密钥。

      放行范围必须**精确到文件**，所以下一条同时断言「同包其它文件仍拦」。
    */
    await withArchive(
      {
        'node_modules/jose/dist/webapi/key/import.js': `if (pkcs8.indexOf("${PEM_HEAD}") !== 0) throw new Error();`,
      },
      ({ root, resources }) => {
        expect(() => checkPackage(root, resources)).not.toThrow();
      },
    );
  });

  it('asar 本体被跳过，但内部文件仍逐个检查（不能因此开洞）', async () => {
    /*
      `checkPackage` 里跳过了 asar 归档文件本身（理由见那里的注释），
      这条测试证明覆盖度没有下降：把私钥放进 asar 内**任意位置**，
      仍然会被拦下——因为 entries 循环逐文件调了 inspect。
    */
    await withArchive({ 'dist/nested/deep/fake.pem': FAKE_PRIVATE_KEY }, ({ root, resources }) => {
      expect(() => checkPackage(root, resources)).toThrow(/私钥/);
    });
  });

  it('白名单精确到文件：jose 的其它文件仍被拦', async () => {
    // 同包里出现真密钥字样时，不能因为「包名在白名单」就放过。
    await withArchive(
      {
        'node_modules/jose/dist/webapi/key/other.js': `const leaked = "${PEM_HEAD}";`,
      },
      ({ root, resources }) => {
        expect(() => checkPackage(root, resources)).toThrow(/私钥/);
      },
    );
  });
});
