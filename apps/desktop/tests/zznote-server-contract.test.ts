/**
 * zznote 客户端 ↔ runjam_web 服务端的**契约对齐测试**（PLT-01 × PLT-03）。
 *
 * 两边是独立仓库独立实现，路径/字段名只能靠这种测试对齐。
 * 直接 import runjam_web 的 handler（它是纯 .mjs，无 Deno 专属 API 的部分
 * 在 Node 里能跑），用假 services 验证「客户端发的请求能被路由到正确的
 * 服务端方法，且响应字段客户端能解析」。
 *
 * 这个测试文件放 apps/desktop/tests（app 层可以依赖一切），
 * 但**不 import @zznote/* 之外的东西**——runjam_web 的路径用相对引用。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { PlatformClient, signLicense, type License } from '@zznote/platform';

/**
 * runjam_web 的 handler（相对路径跨仓库引用，仅测试用）。
 * 若 runjam_web 不在预期位置（CI 环境），跳过整个文件——
 * 本测试是「双仓联调」性质，不是单仓 CI 的必过项。
 */
// ESM 没有 __dirname：从 import.meta.url 推。
const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = path.resolve(HERE, '../../..');
const RUNJAM_HANDLER = path.resolve(
  REPO_ROOT,
  '../../runjam_web/supabase/functions/platform/_shared/handler.mjs',
);
const RUNJAM_LICENSES = path.resolve(
  REPO_ROOT,
  '../../runjam_web/supabase/functions/platform/_shared/licenses.mjs',
);
const fileUrl = (p: string): string => `file://${encodeURI(p)}`;

describe('zznote ↔ runjam_web 契约', { repeats: 1 }, () => {
  it.skipIf(!existsHandler())('客户端的每个调用都能被服务端路由', async () => {
    // 用真实的 handler 路由 + 假的 services 执行，记录收到的 (product, route)。
    const calls: string[] = [];
    const token = 't'.repeat(43);
    const machineId = 'ab'.repeat(32);
    const pair = generateKeyPairSync('ed25519');
    const license: License = signLicense(
      {
        product: 'zznote',
        kind: 'device-pro',
        version: 1,
        tier: 'pro',
        machineId,
        issuer: 'https://gwnhrclijjbcdqxmuhgy.supabase.co/functions/v1/platform/zznote',
        environment: 'prod',
        orderId: 'o1',
        issuedAt: Date.now(),
      },
      pair.privateKey,
    );

    const services = {
      sendCode: async (product: string) => {
        calls.push(`${product}/auth/code`);
        return { sent: true };
      },
      verifyCode: async (product: string) => {
        calls.push(`${product}/auth/verify`);
        return { token, account: { user: { email: 'a@b.com' } } };
      },
      logout: async (product: string) => {
        calls.push(`${product}/auth/logout`);
        return { ok: true };
      },
      authenticate: async (product: string, value: string) =>
        value === token ? { id: 'user-1', email: 'a@b.com' } : null,
      snapshot: async (product: string) => {
        calls.push(`${product}/account`);
        return { user: { email: 'a@b.com' }, tier: 'free', wallet: { availableMicros: 500 } };
      },
      checkout: async (product: string, _user: unknown, sku: string, machine: string | null) => {
        calls.push(`${product}/checkout:${sku}:${machine ?? 'account'}`);
        return { ok: true, orderId: 'o1', checkoutUrl: 'https://pancake.waffo.ai/pay' };
      },
      restore: async (product: string, machine: string) => {
        calls.push(`${product}/pro/restore`);
        return machine === machineId ? { license } : { license: null };
      },
    };

    const { createHandler } = (await import(fileUrl(RUNJAM_HANDLER))) as {
      createHandler: (s: unknown) => (req: Request) => Promise<Response>;
    };
    const handle = createHandler(services);

    // 客户端注入这个 handler 作为 fetcher。
    const client = new PlatformClient({
      baseUrl: 'https://supabase-proxy.runjam.app/functions/v1/platform',
      product: 'zznote',
      appVersion: '0.0.0-test',
      fetchImpl: (url, init) => handle(new Request(url, init)),
    });

    // ① 发验证码。
    await client.requestCode('a@b.com');
    // ② 登录。
    const session = await client.login('a@b.com', '123456');
    expect(session.token).toBe(token);
    // ③ 带会话的余额查询。
    const authed = new PlatformClient({
      baseUrl: 'https://supabase-proxy.runjam.app/functions/v1/platform',
      product: 'zznote',
      appVersion: '0.0.0-test',
      token: session.token,
      fetchImpl: (url, init) => handle(new Request(url, init)),
    });
    const balance = await authed.balance();
    expect(balance.micros).toBe(500);
    // ④ 下单（Pro 走 machineId）。
    const order = await authed.createOrder('pro');
    expect(order.checkoutUrl).toBe('https://pancake.waffo.ai/pay');
    expect(order.orderId).toBe('o1');
    // ⑤ 恢复授权。
    const fetched = await authed.fetchLicense(machineId);
    expect(fetched).not.toBeNull();
    // ⑥ 退出登录。
    await authed.logout();

    // 路由全部命中（顺序即调用顺序）。
    expect(calls).toEqual([
      'zznote/auth/code',
      'zznote/auth/verify',
      'zznote/account',
      'zznote/checkout:pro:account',
      'zznote/pro/restore',
      'zznote/auth/logout',
    ]);
  });

  it.skipIf(!existsHandler())('服务端签发的授权能被客户端离线验签', async () => {
    const { issueDeviceLicense } = (await import(fileUrl(RUNJAM_LICENSES))) as {
      issueDeviceLicense: (
        product: string,
        order: { id: string; paidAt: number },
        machineId: string,
        issuer: string,
        environment: string,
        privateKey: unknown,
      ) => { license: { payload: string; signature: string } };
    };
    const machineId = 'cd'.repeat(32);
    const pair = generateKeyPairSync('ed25519');
    const issuer = 'https://gwnhrclijjbcdqxmuhgy.supabase.co/functions/v1/platform/zznote';

    const issued = issueDeviceLicense(
      'zznote',
      { id: 'order-9', paidAt: Date.now() },
      machineId,
      issuer,
      'prod',
      pair.privateKey,
    );

    // 客户端的离线验签（packages/platform 的 device-pro）。
    const { checkLicense } = await import('@zznote/platform');
    // 离线验签的 context 必须带本机 machineId：授权是绑机器的。
    const result = checkLicense(
      { payload: issued.license.payload, signature: issued.license.signature },
      {
        publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        product: 'zznote',
        environment: 'prod',
        issuer,
        machineId,
      },
    );
    expect(result.ok).toBe(true);
  });
});

/** runjam_web 的 handler 是否在预期位置。 */
function existsHandler(): boolean {
  try {
    readFileSync(RUNJAM_HANDLER, 'utf8');
    return true;
  } catch {
    return false;
  }
}
