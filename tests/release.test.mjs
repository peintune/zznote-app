/**
 * M0-03 发布脚本的回归测试：版本计算、版本同步、发布前置条件。
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  applyVersion,
  compareVersions,
  nextVersion,
  parseVersion,
} from '../scripts/release-version.mjs';

const require = createRequire(import.meta.url);
const { prepareRelease } = require('../scripts/prepare-release.cjs');

function releaseFixture({ version = '0.1.0', desktopVersion = version, builder = {} } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-release-'));
  const write = (relative, content) => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`,
    );
  };
  write('package.json', { name: 'zznote-app', version, private: true });
  write('apps/desktop/package.json', { name: '@zznote/desktop', version: desktopVersion });
  write('apps/desktop/electron-builder.json', builder);
  write('pnpm-lock.yaml', 'lockfileVersion: 9.0\n');
  write('.github/workflows/build.yml', 'name: Build\n');
  write('scripts/release.sh', '#!/usr/bin/env bash\n');
  // REL-01：签名所需的 entitlements 是发布必需文件（缺失会静默少权限）。
  write('build/entitlements.mac.plist', '<plist version="1.0"><dict/></plist>\n');
  write('build/entitlements.mac.inherit.plist', '<plist version="1.0"><dict/></plist>\n');
  return { root, write };
}

describe('版本号计算', () => {
  it('只接受 x.y.z 正式版本', () => {
    expect(parseVersion('1.2.3')).toEqual([1n, 2n, 3n]);
    expect(parseVersion('v1.2.3')).toBeNull();
    expect(parseVersion('1.2.3-beta.1')).toBeNull();
    expect(parseVersion('01.2.3')).toBeNull();
  });

  it('自动 patch 取当前版本与最新 tag 的较大值', () => {
    expect(nextVersion({ current: '0.0.0', tags: [] })).toBe('0.0.1');
    expect(nextVersion({ current: '0.0.0', tags: ['v0.0.5', 'v0.0.3'] })).toBe('0.0.6');
    expect(nextVersion({ current: '1.2.0', tags: ['v0.9.9'] })).toBe('1.2.1');
    expect(nextVersion({ current: '1.0.0', tags: ['not-a-tag'] })).toBe('1.0.1');
  });

  it('指定版本必须合法、不低于当前版本、且高于已发布 tag', () => {
    expect(nextVersion({ current: '0.1.0', tags: ['v0.1.0'], requested: 'v1.0.0' })).toBe('1.0.0');
    expect(() => nextVersion({ current: '0.1.0', requested: '0.0.9' })).toThrow(/不能低于当前版本/);
    expect(() => nextVersion({ current: '0.1.0', tags: ['v0.3.0'], requested: '0.3.0' })).toThrow(
      /高于已发布标签/,
    );
    expect(() => nextVersion({ current: '0.1.0', requested: '1.0' })).toThrow(/x\.y\.z/);
  });

  it('compareVersions 逐段比较', () => {
    expect(compareVersions(parseVersion('1.10.0'), parseVersion('1.9.9'))).toBe(1);
    expect(compareVersions(parseVersion('1.0.0'), parseVersion('1.0.0'))).toBe(0);
    expect(compareVersions(parseVersion('0.9.0'), parseVersion('1.0.0'))).toBe(-1);
  });

  it('applyVersion 同步根与 desktop 两个 package.json', () => {
    const { root } = releaseFixture();
    try {
      applyVersion(root, '2.3.4');
      expect(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version).toBe(
        '2.3.4',
      );
      expect(
        JSON.parse(readFileSync(path.join(root, 'apps/desktop/package.json'), 'utf8')).version,
      ).toBe('2.3.4');
      expect(() => applyVersion(root, 'bad')).toThrow(/版本号不合法/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('发布前置检查', () => {
  it('版本号、tag、必需文件与未签名配置都合规时通过', () => {
    const { root } = releaseFixture();
    try {
      const result = prepareRelease(root, { refType: 'tag', refName: 'v0.1.0' });
      expect(result.version).toBe('0.1.0');
      expect(result.checkedFiles).toBeGreaterThan(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    [
      '两个 package.json 版本不一致',
      (f) => f.write('apps/desktop/package.json', { name: '@zznote/desktop', version: '0.0.9' }),
      /版本必须与根版本一致/,
    ],
    ['tag 与版本不匹配', () => {}, /tag 必须/, { refType: 'tag', refName: 'v9.9.9' }],
    [
      '缺少 CI workflow',
      (f) => rmSync(path.join(f.root, '.github/workflows/build.yml')),
      /发布必需文件缺失/,
    ],
    [
      // REL-01 之后签名是目标而非禁止项：禁止的是「证书路径/密码进仓库」。
      '证书路径写进仓库',
      (f) => f.write('apps/desktop/electron-builder.json', { cscLink: 'cert.p12' }),
      /GitHub Secrets/,
    ],
  ])('%s 时拒绝发布', (_label, mutate, message, options) => {
    const fixture = releaseFixture();
    try {
      mutate(fixture);
      expect(() => prepareRelease(fixture.root, options)).toThrow(message);
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });
});

describe('发布配置生成（REL-03）', () => {
  /** 带环境变量的 prepareRelease。 */
  function runWithEnv(env) {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      const { root } = releaseFixture();
      try {
        prepareRelease(root);
        const file = path.join(root, 'apps/desktop/config.release.json');
        return { root, config: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null };
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    } finally {
      for (const key of Object.keys(env)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  }

  const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n';

  it('没有环境变量时不生成配置文件（运行时降级到免费版/不显示链接）', () => {
    const { config } = runWithEnv({ ZZ_ED25519_PUBLIC_KEY: '', ZZ_LEGAL_HOME: '' });
    expect(config).toBeNull();
  });

  it('有公钥时写入 ed25519PublicKey', () => {
    const { config } = runWithEnv({ ZZ_ED25519_PUBLIC_KEY: PUBLIC_KEY });
    expect(config?.ed25519PublicKey).toContain('BEGIN PUBLIC KEY');
  });

  it('私钥被拒绝（打包产物带私钥 = 谁都能签发授权）', () => {
    expect(() =>
      runWithEnv({
        ZZ_ED25519_PUBLIC_KEY:
          ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ') + '\nx\n-----END PRIVATE KEY-----',
      }),
    ).toThrow(/公钥/);
  });

  it('法务链接写入 legal 字段', () => {
    const { config } = runWithEnv({
      ZZ_LEGAL_PRIVACY: 'https://knownnote.com/privacy',
      ZZ_LEGAL_TERMS: 'https://knownnote.com/terms',
    });
    expect(config?.legal?.privacy).toBe('https://knownnote.com/privacy');
    expect(config?.legal?.terms).toBe('https://knownnote.com/terms');
    expect(config?.legal?.refund).toBeUndefined();
  });

  it('非 https 的法务地址被拒绝', () => {
    expect(() => runWithEnv({ ZZ_LEGAL_PRIVACY: 'http://knownnote.com/privacy' })).toThrow(/https/);
  });
});
