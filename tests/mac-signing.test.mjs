import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktop = path.join(root, 'apps/desktop');

function configWith(env = {}) {
  const childEnv = { ...process.env };
  for (const name of [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'APPLE_ID',
    'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID',
  ])
    delete childEnv[name];
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['-e', 'console.log(JSON.stringify(require("./electron-builder.cjs")))'],
      { cwd: desktop, env: { ...childEnv, ...env }, encoding: 'utf8' },
    ),
  );
}

it('无证书构建显式请求 ad-hoc，保留 hardened runtime 且其 entitlements 可读取', () => {
  const { mac } = configWith();
  expect(mac.identity).toBe('-');
  expect(mac.hardenedRuntime).toBe(true);
  expect(mac.notarize).toBe(false);
  for (const file of [mac.entitlements, mac.entitlementsInherit]) {
    const resolved = path.resolve(desktop, file);
    expect(existsSync(resolved), resolved).toBe(true);
    expect(readFileSync(resolved, 'utf8')).toContain(
      'com.apple.security.cs.disable-library-validation',
    );
    expect(readFileSync(resolved, 'utf8')).toContain('com.apple.security.cs.allow-jit');
  }
});

it('有证书时启用身份查找，正式签名不授予 ad-hoc 的 library-validation 例外', () => {
  const { mac } = configWith({ CSC_LINK: 'fixture-certificate' });
  expect(mac.identity).toBeUndefined();
  expect(mac.hardenedRuntime).toBe(true);
  expect(mac.notarize).toBe(false);
  for (const file of [mac.entitlements, mac.entitlementsInherit]) {
    const resolved = path.resolve(desktop, file);
    expect(existsSync(resolved), resolved).toBe(true);
    expect(readFileSync(resolved, 'utf8')).not.toContain(
      'com.apple.security.cs.disable-library-validation',
    );
  }
});

it('只有证书和公证凭据齐全时才在打包前公证', () => {
  const notarization = {
    APPLE_ID: 'fixture',
    APPLE_APP_SPECIFIC_PASSWORD: 'fixture',
    APPLE_TEAM_ID: 'fixture',
  };
  expect(configWith(notarization).mac.notarize).toBe(false);
  expect(configWith({ CSC_LINK: 'fixture-certificate', ...notarization }).mac.notarize).toBe(true);
  expect(configWith({ CSC_LINK: 'fixture-certificate', APPLE_ID: 'fixture' }).mac.notarize).toBe(
    false,
  );
});
