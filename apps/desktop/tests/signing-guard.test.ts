/**
 * 签名配置守卫的核心测试（REL-01）。
 *
 * 重点是**机密的边界**：证书路径与密码绝不能进仓库配置，
 * 但签名本身（identity 字符串、notarize、entitlements）必须被允许。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require_ = createRequire(import.meta.url);
const { prepareRelease } = require_('../../../scripts/prepare-release.cjs') as {
  prepareRelease: (
    root: string,
    options?: { refType?: string; refName?: string },
  ) => { version: string; checkedFiles: number };
};

const roots: string[] = [];

/** 造一个最小可用的仓库根。 */
function makeRoot(builder: Record<string, unknown>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-sign-'));
  roots.push(root);
  const write = (rel: string, content: unknown): void => {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  };
  write('package.json', { version: '1.0.0' });
  write('apps/desktop/package.json', { version: '1.0.0' });
  write('pnpm-lock.yaml', '');
  write('apps/desktop/electron-builder.json', builder);
  write('.github/workflows/build.yml', 'name: x\n');
  write('scripts/release.sh', '');
  // entitlements（守卫要求存在）。
  write('build/entitlements.mac.plist', '<plist/>');
  write('build/entitlements.mac.inherit.plist', '<plist/>');
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('签名配置守卫', () => {
  it('允许显式跳过签名（identity: null）', () => {
    const root = makeRoot({ mac: { identity: null } });
    expect(() => prepareRelease(root)).not.toThrow();
  });

  it('允许 CI 注入的 identity 字符串', () => {
    const root = makeRoot({ mac: { identity: 'Developer ID Application: Foo (TEAM123)' } });
    expect(() => prepareRelease(root)).not.toThrow();
  });

  it('允许 notarize 与 hardenedRuntime 配置', () => {
    const root = makeRoot({ mac: { identity: null, hardenedRuntime: true, notarize: true } });
    expect(() => prepareRelease(root)).not.toThrow();
  });

  it('拒绝写进仓库的 cscLink（证书路径）', () => {
    const root = makeRoot({ mac: { identity: null, cscLink: '/Users/me/cert.p12' } });
    expect(() => prepareRelease(root)).toThrow(/GitHub Secrets/);
  });

  it('拒绝写进仓库的 cscKeyPassword', () => {
    const root = makeRoot({ mac: { cscKeyPassword: 'secret' } });
    expect(() => prepareRelease(root)).toThrow(/GitHub Secrets/);
  });

  it('拒绝 win 下的 signtool 证书密码', () => {
    const root = makeRoot({ win: { cscKeyPassword: 'secret' } });
    expect(() => prepareRelease(root)).toThrow(/GitHub Secrets/);
  });

  it('拒绝空字符串 identity（必须用 null 表示不签名）', () => {
    const root = makeRoot({ mac: { identity: '' } });
    expect(() => prepareRelease(root)).toThrow(/null/);
  });

  it('拒绝非字符串非 null 的 identity', () => {
    const root = makeRoot({ mac: { identity: 123 } });
    expect(() => prepareRelease(root)).toThrow(/字符串或 null/);
  });

  it('entitlements 缺失时报错（避免静默少权限）', () => {
    const root = makeRoot({ mac: { identity: null } });
    rmSync(path.join(root, 'build/entitlements.mac.inherit.plist'));
    expect(() => prepareRelease(root)).toThrow(/entitlements/);
  });
});

describe('仓库里的真实配置', () => {
  const repoRoot = path.resolve(__dirname, '../../..');

  it('mac 配置带 hardenedRuntime 与 entitlements', () => {
    const builder = JSON.parse(
      readFileSync(path.join(repoRoot, 'apps/desktop/electron-builder.json'), 'utf8'),
    ) as { mac: Record<string, unknown> };
    expect(builder.mac.hardenedRuntime).toBe(true);
    expect(builder.mac.entitlements).toBe('../../build/entitlements.mac.adhoc.plist');
    // 子进程继承配置必须有：否则 ELECTRON_RUN_AS_NODE 启动的 MCP 会被系统杀掉。
    expect(builder.mac.entitlementsInherit).toBe(
      '../../build/entitlements.mac.adhoc.inherit.plist',
    );
    // null 会跳过签名；无证书构建必须显式请求 ad-hoc。
    expect(builder.mac.identity).toBe('-');
  });

  it('主进程与继承 entitlements 都含 allow-jit', () => {
    for (const file of ['build/entitlements.mac.plist', 'build/entitlements.mac.inherit.plist']) {
      const text = readFileSync(path.join(repoRoot, file), 'utf8');
      expect(text, file).toContain('com.apple.security.cs.allow-jit');
    }
    // 继承配置必须有 inherit 标记。
    expect(
      readFileSync(path.join(repoRoot, 'build/entitlements.mac.inherit.plist'), 'utf8'),
    ).toContain('com.apple.security.inherit');
  });

  it('entitlements 不申请用不到的隐私权限', () => {
    const text = readFileSync(path.join(repoRoot, 'build/entitlements.mac.plist'), 'utf8');
    for (const forbidden of [
      'device.camera',
      'device.microphone',
      'device.audio-input',
      'personal-information.location',
      'personal-information.contacts',
      'automation.apple-events',
    ]) {
      expect(text, `不该申请 ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('workflow 的签名配置来自 Secrets 而不是仓库', () => {
    const workflow = readFileSync(path.join(repoRoot, '.github/workflows/build.yml'), 'utf8');
    // 必须引用 Secrets。
    expect(workflow).toContain('secrets.MAC_CSC_LINK');
    expect(workflow).toContain('secrets.WIN_CSC_LINK');
    expect(workflow).toContain('secrets.APPLE_ID');
    // 不能出现真实证书路径或密码字面量。
    expect(workflow).not.toMatch(/\.p12/);
    expect(workflow).not.toMatch(/BEGIN (RSA |EC )?PRIVATE KEY/);
    // 没有证书时必须降级而不是失败。
    expect(workflow).toContain('CSC_IDENTITY_AUTO_DISCOVERY=false');
  });
});
