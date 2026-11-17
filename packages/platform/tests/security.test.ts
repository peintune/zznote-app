/**
 * 设备指纹与支付地址校验（PLT-02）。
 *
 * 两个安全边界：
 * - 指纹：原始机器 ID **绝不能**出现在输出里；
 * - 支付地址：域名白名单要精确匹配，`waffo.ai.evil.com` 与
 *   `evil.com/?x=waffo.ai` 都必须拒绝。
 */

import { describe, expect, it } from 'vitest';

import {
  FINGERPRINT_PREFIX,
  MachineIdentity,
  MachineIdentityError,
  PaymentUrlError,
  fingerprint,
  isPaymentUrl,
  paymentUrl,
} from '../src/index';

const RAW_UUID = '0A1B2C3D-4E5F-6071-8293-A4B5C6D7E8F9';

describe('指纹计算', () => {
  it('同一机器产出同一个 64 位 hex', () => {
    const first = fingerprint(RAW_UUID);
    const second = fingerprint(RAW_UUID);
    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
  });

  it('不同机器产出不同指纹', () => {
    expect(fingerprint(RAW_UUID)).not.toBe(fingerprint('11111111-2222-3333-4444-555555555555'));
  });

  it('大小写与连字符不影响结果', () => {
    expect(fingerprint(RAW_UUID)).toBe(fingerprint(RAW_UUID.toLowerCase().replace(/-/g, '')));
  });

  it('不同平台产出不同指纹（同一机器跨平台不可关联）', () => {
    expect(fingerprint(RAW_UUID, 'darwin')).not.toBe(fingerprint(RAW_UUID, 'win32'));
  });

  it('指纹里不含原始 ID', () => {
    const result = fingerprint(RAW_UUID);
    // 关键隐私断言：原始 UUID 的任何片段都不该出现在结果里。
    expect(result).not.toContain('0a1b2c3d');
    expect(result).not.toContain(RAW_UUID.toLowerCase());
  });

  it('前缀带产品名与版本（跨产品不可关联）', () => {
    expect(FINGERPRINT_PREFIX).toBe('zznote.machine.v1');
  });

  it('全 0 / 全 f 视为无效（读到了假值）', () => {
    expect(() => fingerprint('0'.repeat(32))).toThrow(MachineIdentityError);
    expect(() => fingerprint('f'.repeat(32))).toThrow(MachineIdentityError);
  });

  it('格式不对视为无效', () => {
    expect(() => fingerprint('abc')).toThrow(MachineIdentityError);
    expect(() => fingerprint('')).toThrow(MachineIdentityError);
  });
});

describe('MachineIdentity 缓存', () => {
  it('多次调用只读一次原始标识', async () => {
    let calls = 0;
    const identity = new MachineIdentity(async () => {
      calls += 1;
      return RAW_UUID;
    });

    await identity.get();
    await identity.get();
    await identity.get();
    // ioreg 要几十毫秒，缓存是必要的。
    expect(calls).toBe(1);
  });

  it('失败时 get 抛错、tryGet 返回 null', async () => {
    const identity = new MachineIdentity(async () => {
      throw new MachineIdentityError();
    });
    await expect(identity.get()).rejects.toThrow(MachineIdentityError);
    await expect(identity.tryGet()).resolves.toBeNull();
  });

  it('失败后可以重试（不缓存错误）', async () => {
    let attempt = 0;
    const identity = new MachineIdentity(async () => {
      attempt += 1;
      if (attempt === 1) throw new MachineIdentityError();
      return RAW_UUID;
    });
    await expect(identity.tryGet()).resolves.toBeNull();
    await expect(identity.get()).resolves.toMatch(/^[a-f0-9]{64}$/);
  });

  it('reset 清掉缓存', async () => {
    let calls = 0;
    const identity = new MachineIdentity(async () => {
      calls += 1;
      return RAW_UUID;
    });
    await identity.get();
    identity.reset();
    await identity.get();
    expect(calls).toBe(2);
  });
});

describe('支付地址白名单', () => {
  it('允许 waffo 收银台', () => {
    expect(paymentUrl('https://checkout.waffo.ai/pay?x=1').hostname).toBe('checkout.waffo.ai');
    expect(paymentUrl('https://pancake.waffo.ai/order').hostname).toBe('pancake.waffo.ai');
  });

  it('拒绝伪装域名', () => {
    // 这些是真实存在的钓鱼手法。
    for (const url of [
      'https://checkout.waffo.ai.evil.com/pay',
      'https://evil.com/?next=checkout.waffo.ai',
      'https://evil-waffo.ai/pay',
      'https://waffo.ai/pay',
    ]) {
      expect(() => paymentUrl(url), url).toThrow(PaymentUrlError);
    }
  });

  it('拒绝 http', () => {
    expect(() => paymentUrl('http://checkout.waffo.ai/pay')).toThrow(PaymentUrlError);
  });

  it('拒绝带账号（https://waffo.ai@evil.com 看起来像 waffo）', () => {
    expect(() => paymentUrl('https://checkout.waffo.ai@evil.com/pay')).toThrow(PaymentUrlError);
  });

  it('拒绝带端口（另一台机器）', () => {
    expect(() => paymentUrl('https://checkout.waffo.ai:8443/pay')).toThrow(PaymentUrlError);
  });

  it('拒绝非 URL', () => {
    expect(() => paymentUrl('随便一段话')).toThrow(PaymentUrlError);
  });

  it('isPaymentUrl 不抛错', () => {
    expect(isPaymentUrl('https://checkout.waffo.ai/pay')).toBe(true);
    expect(isPaymentUrl('https://evil.com')).toBe(false);
    expect(isPaymentUrl('not-a-url')).toBe(false);
  });
});
