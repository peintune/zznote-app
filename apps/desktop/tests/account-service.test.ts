/**
 * 账号与 Pro 授权服务（PLT-03）。
 *
 * 三条核心契约：
 * 1. **离线可用**：有本地授权时，不联网也是 Pro；
 * 2. **网络失败不清授权**：买断制下网络问题不该让用户失去已购功能；
 * 3. **授权过期要说清原因**：属于别的设备 vs 签名坏了，处置完全不同。
 */

import { generateKeyPairSync } from 'node:crypto';

import {
  MachineIdentity,
  signLicense,
  type License,
  type PlatformClient,
  type Session,
} from '@zznote/platform';
import { describe, expect, it, vi } from 'vitest';

import { AccountService, type AccountDeps } from '../src/main/account-service';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const machineRaw = '0A1B2C3D-4E5F-6071-8293-A4B5C6D7E8F9';

/** 造一个「本机」指纹。 */
async function machineIdOf(): Promise<string> {
  return new MachineIdentity(async () => machineRaw).get();
}

/** 构造一个合法的本机授权。 */
async function validLicense(): Promise<License> {
  const machineId = await machineIdOf();
  return signLicense(
    {
      product: 'zznote',
      kind: 'device-pro',
      version: 1,
      tier: 'pro',
      environment: 'prod',
      issuer: 'runjam-platform',
      machineId,
      orderId: 'order-1',
    },
    privateKey,
  );
}

/** 一套可注入的依赖。 */
async function makeDeps(overrides: Partial<AccountDeps> = {}): Promise<{
  deps: AccountDeps;
  state: { license: License | null; session: Session | null };
  client: {
    fetchLicense: ReturnType<typeof vi.fn>;
    login: ReturnType<typeof vi.fn>;
    createOrder: ReturnType<typeof vi.fn>;
  };
}> {
  const state: { license: License | null; session: Session | null } = {
    license: null,
    session: null,
  };

  const client = {
    fetchLicense: vi.fn(async () => null),
    logout: vi.fn(async () => undefined),
    login: vi.fn(async () => ({
      token: 'tok',
      email: 'a@b.com',
      expiresAt: '2030-01-01',
    })),
    createOrder: vi.fn(async () => ({
      checkoutUrl: 'https://checkout.waffo.ai/pay',
      orderId: 'o1',
    })),
  };

  const deps: AccountDeps = {
    identity: new MachineIdentity(async () => machineRaw),
    createClient: () => client as unknown as PlatformClient,
    loadLicense: () => state.license,
    saveLicense: (license) => {
      state.license = license;
    },
    loadSession: () => state.session,
    saveSession: (session) => {
      state.session = session;
    },
    licenseContext: {
      publicKey,
      product: 'zznote',
      environment: 'prod',
      issuer: 'runjam-platform',
    },
    ...overrides,
  };

  return { deps, state, client };
}

describe('初始化（离线）', () => {
  it('没有授权时是免费版', async () => {
    const { deps } = await makeDeps();
    const service = new AccountService(deps);
    const status = await service.init();
    expect(status.pro).toBe(false);
    expect(service.tier()).toBe('free');
  });

  it('有合法本地授权时是 Pro，**且不联网**', async () => {
    const { deps, state, client } = await makeDeps();
    state.license = await validLicense();

    const service = new AccountService(deps);
    const status = await service.init();

    expect(status.pro).toBe(true);
    expect(service.tier()).toBe('pro');
    // 关键：离线可用。
    expect(client.fetchLicense).not.toHaveBeenCalled();
  });

  it('读不到机器指纹时降级为免费版并给提示', async () => {
    const { deps } = await makeDeps({
      identity: new MachineIdentity(async () => {
        throw new Error('no identity');
      }),
    });
    const service = new AccountService(deps);
    const status = await service.init();

    expect(status.pro).toBe(false);
    expect(status.available).toBe(false);
    expect(status.error).toContain('无法读取本机设备标识');
  });

  it('授权属于别的机器时 pro=false 且 problem=machine', async () => {
    const { deps, state } = await makeDeps();
    state.license = signLicense(
      {
        product: 'zznote',
        kind: 'device-pro',
        version: 1,
        tier: 'pro',
        environment: 'prod',
        issuer: 'runjam-platform',
        machineId: 'b'.repeat(64),
        orderId: 'o1',
      },
      privateKey,
    );

    const service = new AccountService(deps);
    const status = await service.init();
    expect(status.pro).toBe(false);
    expect(status.problem).toBe('machine');
  });

  it('签名损坏时 problem=signature', async () => {
    const { deps, state } = await makeDeps();
    const good = await validLicense();
    state.license = { payload: good.payload, signature: 'x'.repeat(86) };

    const service = new AccountService(deps);
    const status = await service.init();
    expect(status.problem).toBe('signature');
  });
});

describe('登录', () => {
  it('登录成功后有会话并尝试拉授权', async () => {
    const { deps, state, client } = await makeDeps();
    client.fetchLicense.mockResolvedValue(await validLicense());

    const service = new AccountService(deps);
    await service.init();
    const status = await service.login('a@b.com', '123456');

    expect(status.signedIn).toBe(true);
    expect(status.email).toBe('a@b.com');
    expect(status.pro).toBe(true);
    expect(state.session?.token).toBe('tok');
    // 授权被落盘。
    expect(state.license).not.toBeNull();
  });

  it('登录后服务端没有授权时仍是免费版', async () => {
    const { deps } = await makeDeps();
    const service = new AccountService(deps);
    await service.init();
    const status = await service.login('a@b.com', '123456');
    expect(status.pro).toBe(false);
  });

  it('登出清会话与授权', async () => {
    const { deps, state, client } = await makeDeps();
    client.fetchLicense.mockResolvedValue(await validLicense());

    const service = new AccountService(deps);
    await service.init();
    await service.login('a@b.com', '123456');
    expect(service.tier()).toBe('pro');

    const status = await service.logout();
    expect(status.pro).toBe(false);
    expect(status.signedIn).toBe(false);
    expect(state.session).toBeNull();
    expect(state.license).toBeNull();
  });
});

describe('刷新授权', () => {
  it('网络失败时**保留**本地授权（买断制不能因断网失去功能）', async () => {
    const { deps, state, client } = await makeDeps();
    state.license = await validLicense();
    state.session = { token: 'tok', email: 'a@b.com', expiresAt: '2030-01-01' };
    client.fetchLicense.mockRejectedValue(
      Object.assign(new Error('网络异常'), { code: 'network' }),
    );

    const service = new AccountService(deps);
    await service.init();
    const status = await service.refresh();

    // 关键：仍是 Pro。
    expect(status.pro).toBe(true);
    // 但提示了无法检查。
    expect(status.error).toContain('网络异常');
  });

  it('服务端返回 null 时不清除本地授权', async () => {
    // 可能是退款处理中或接口异常，静默降级会让用户以为「买了没了」。
    const { deps, state, client } = await makeDeps();
    state.license = await validLicense();
    state.session = { token: 'tok', email: 'a@b.com', expiresAt: '2030-01-01' };
    client.fetchLicense.mockResolvedValue(null);

    const service = new AccountService(deps);
    await service.init();
    const status = await service.refresh();
    expect(status.pro).toBe(true);
  });

  it('服务端返回新授权时更新并落盘', async () => {
    const { deps, state, client } = await makeDeps();
    const fresh = await validLicense();
    state.session = { token: 'tok', email: 'a@b.com', expiresAt: '2030-01-01' };
    client.fetchLicense.mockResolvedValue(fresh);

    const service = new AccountService(deps);
    await service.init();
    const status = await service.refresh();

    expect(status.pro).toBe(true);
    expect(state.license).toEqual(fresh);
  });

  it('未登录时只验本地授权，不发请求', async () => {
    const { deps, state, client } = await makeDeps();
    state.license = await validLicense();

    const service = new AccountService(deps);
    await service.init();
    await service.refresh();
    expect(client.fetchLicense).not.toHaveBeenCalled();
  });
});

describe('购买', () => {
  it('未登录时拒绝下单', async () => {
    const { deps } = await makeDeps();
    const service = new AccountService(deps);
    await service.init();
    await expect(service.createOrder('pro-lifetime')).rejects.toThrow('请先登录');
  });

  it('登录后返回收银台地址', async () => {
    const { deps, state, client } = await makeDeps();
    state.session = { token: 'tok', email: 'a@b.com', expiresAt: '2030-01-01' };
    const service = new AccountService(deps);
    await service.init();

    const order = await service.createOrder('pro-lifetime');
    expect(order.checkoutUrl).toBe('https://checkout.waffo.ai/pay');
    expect(client.createOrder).toHaveBeenCalledWith('pro-lifetime');
  });

  it('钓鱼地址被拒绝', async () => {
    const { deps, state, client } = await makeDeps();
    state.session = { token: 'tok', email: 'a@b.com', expiresAt: '2030-01-01' };
    client.createOrder.mockResolvedValue({
      checkoutUrl: 'https://checkout.waffo.ai.evil.com/pay',
      orderId: 'o1',
    });

    const service = new AccountService(deps);
    await service.init();
    // 服务端被攻破或中间人篡改时，不能把用户导向钓鱼页。
    await expect(service.createOrder('pro-lifetime')).rejects.toThrow('支付地址未通过验证');
  });
});

describe('并发', () => {
  it('并发的 init 与 login 串行执行', async () => {
    const { deps, state, client } = await makeDeps();
    client.fetchLicense.mockResolvedValue(await validLicense());

    const service = new AccountService(deps);
    // 同时发起，不应互相覆盖状态。
    await Promise.all([service.init(), service.login('a@b.com', '123456')]);

    expect(state.session?.token).toBe('tok');
    expect(state.license).not.toBeNull();
    expect(service.current().pro).toBe(true);
  });
});

describe('旧激活码兑换（PLT-04）', () => {
  it('新兑换：保存授权并变 Pro', async () => {
    const machineId = await machineIdOf();
    const license = await validLicense();
    void machineId;
    const { deps, state, client } = await makeDeps();
    client.redeemLegacy = vi.fn(async () => ({ reused: false, license }));
    const service = new AccountService(deps);

    const result = await service.redeemLegacy('OLD-CODE-1');
    expect(result.reused).toBe(false);
    expect(result.pro).toBe(true);
    expect(result.error).toBe('');
    expect(state.license).toEqual(license);
  });

  it('重复兑换：幂等返回 reused', async () => {
    const { deps, client } = await makeDeps();
    client.redeemLegacy = vi.fn(async () => ({ reused: true }));
    const service = new AccountService(deps);

    const result = await service.redeemLegacy('OLD-CODE-1');
    expect(result.reused).toBe(true);
    expect(result.error).toBe('');
  });

  it('网络/业务失败：返回错误信息而不是抛异常', async () => {
    const { deps, client } = await makeDeps();
    client.redeemLegacy = vi.fn(async () => {
      throw new Error('激活码不存在或已停用');
    });
    const service = new AccountService(deps);

    const result = await service.redeemLegacy('BAD-CODE');
    expect(result.pro).toBe(false);
    expect(result.error).toContain('不存在');
  });
});
