/**
 * 授权离线验签（PLT-02）。
 *
 * 这一层是**付费边界的技术实现**：验签漏一个字段，别人就能拿别人的授权免费用。
 * 所以每个字段都单独测一个反例。
 */

import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  checkLicense,
  demoPayload,
  signLicense,
  type LicenseContext,
  type LicensePayload,
} from '../src/index';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');

const machineId = 'a'.repeat(64);

function context(overrides: Partial<LicenseContext> = {}): LicenseContext {
  return {
    publicKey,
    product: 'zznote',
    environment: 'prod',
    issuer: 'runjam-platform',
    machineId,
    ...overrides,
  };
}

function payload(overrides: Partial<LicensePayload> = {}): Omit<LicensePayload, 'issuedAt'> {
  return {
    product: 'zznote',
    kind: 'device-pro',
    version: 1,
    tier: 'pro',
    environment: 'prod',
    issuer: 'runjam-platform',
    machineId,
    orderId: 'order-123',
    ...overrides,
  };
}

describe('合法授权', () => {
  it('验签通过并返回 payload', () => {
    const license = signLicense(payload(), privateKey);
    const result = checkLicense(license, context());
    expect(result.ok).toBe(true);
    expect(result.ok && result.payload.machineId).toBe(machineId);
  });
});

describe('每个字段都要校验', () => {
  const cases: { name: string; patch: Partial<LicensePayload>; problem: string }[] = [
    { name: '产品不对', patch: { product: 'pasteguana' }, problem: 'product' },
    { name: 'kind 不对', patch: { kind: 'org-license' as never }, problem: 'kind' },
    { name: '版本不对', patch: { version: 2 as never }, problem: 'version' },
    { name: '不是 pro', patch: { tier: 'free' as never }, problem: 'tier' },
    { name: '环境不对', patch: { environment: 'test' }, problem: 'environment' },
    { name: '签发者不对', patch: { issuer: 'evil' }, problem: 'issuer' },
    { name: '机器指纹不对', patch: { machineId: 'b'.repeat(64) }, problem: 'machine' },
    { name: '机器指纹格式不对', patch: { machineId: 'abc' }, problem: 'machine' },
    { name: '订单号为空', patch: { orderId: '' }, problem: 'order' },
  ];

  for (const item of cases) {
    it(item.name, () => {
      const license = signLicense(payload(item.patch), privateKey);
      const result = checkLicense(license, context());
      expect(result.ok).toBe(false);
      expect(!result.ok && result.problem).toBe(item.problem);
    });
  }

  it('机器指纹不对是**最关键**的一条：别人不能拿别人的授权', () => {
    const someoneElse = signLicense(payload({ machineId: 'c'.repeat(64) }), privateKey);
    expect(checkLicense(someoneElse, context())).toMatchObject({ ok: false, problem: 'machine' });
  });
});

describe('签名', () => {
  it('用另一把私钥签的授权验不过', () => {
    const forged = signLicense(payload(), other.privateKey);
    const result = checkLicense(forged, context());
    expect(result).toMatchObject({ ok: false, problem: 'signature' });
  });

  it('篡改 payload 后签名失效', () => {
    const license = signLicense(payload(), privateKey);
    // 把 payload 解出来改 machineId 再塞回去（签名还是原来那个）。
    const decoded = JSON.parse(
      Buffer.from(license.payload, 'base64url').toString(),
    ) as LicensePayload;
    decoded.machineId = 'd'.repeat(64);
    const tampered = {
      payload: Buffer.from(JSON.stringify(decoded)).toString('base64url'),
      signature: license.signature,
    };
    expect(checkLicense(tampered, context())).toMatchObject({ ok: false, problem: 'signature' });
  });

  it('公钥格式坏掉当作签名失败而不是抛错', () => {
    const license = signLicense(payload(), privateKey);
    const result = checkLicense(license, context({ publicKey: 'not-a-key' }));
    expect(result).toMatchObject({ ok: false, problem: 'signature' });
  });

  it('畸形输入被拒绝', () => {
    expect(checkLicense(null, context())).toMatchObject({ ok: false, problem: 'malformed' });
    expect(checkLicense({ payload: '', signature: '' }, context())).toMatchObject({
      ok: false,
      problem: 'malformed',
    });
    expect(checkLicense({ payload: 'x'.repeat(5000), signature: 'y' }, context())).toMatchObject({
      ok: false,
      problem: 'malformed',
    });
  });
});

describe('签发时间', () => {
  it('未来太远的授权被拒绝（防止伪造长期有效）', () => {
    const license = signLicense({ ...payload(), issuedAt: Date.now() + 3_600_000 }, privateKey);
    expect(checkLicense(license, context())).toMatchObject({ ok: false, problem: 'issuedAt' });
  });

  it('允许 60 秒内的时钟偏差', () => {
    const license = signLicense({ ...payload(), issuedAt: Date.now() + 30_000 }, privateKey);
    expect(checkLicense(license, context()).ok).toBe(true);
  });

  it('非整数或负数时间被拒绝', () => {
    expect(
      checkLicense(signLicense({ ...payload(), issuedAt: -1 }, privateKey), context()),
    ).toMatchObject({ ok: false, problem: 'issuedAt' });
  });
});

describe('Demo 授权', () => {
  it('demo 环境的授权只能通过 demo 上下文', () => {
    const license = signLicense(demoPayload(machineId, 'runjam-platform'), privateKey);
    expect(checkLicense(license, context({ environment: 'demo' })).ok).toBe(true);
    // 生产环境下必须拒绝：否则测试授权能当正版用。
    expect(checkLicense(license, context({ environment: 'prod' }))).toMatchObject({
      ok: false,
      problem: 'environment',
    });
  });
});
