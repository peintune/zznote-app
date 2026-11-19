/**
 * 托管 AI 路由的核心测试（AI-02）。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AiSettings,
  HOSTED_PROVIDER_ID,
  HOSTED_SERVICE,
  describeHostedError,
  isHostedProvider,
} from '../src/index';
import type { SafeStorageLike } from '../src/index';

const dirs: string[] = [];

function makeSettings(): AiSettings {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-hosted-'));
  dirs.push(dir);
  const storage: SafeStorageLike = {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'base64'),
    decryptString: (encrypted) => encrypted.toString('base64'),
  };
  return new AiSettings(dir, storage);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('托管路由标识', () => {
  it('hosted 是保留 id', () => {
    expect(isHostedProvider('hosted')).toBe(true);
    expect(isHostedProvider('deepseek')).toBe(false);
  });

  it('用户不能创建名为 hosted 的 provider', async () => {
    const settings = makeSettings();
    await settings.init();
    await expect(
      settings.saveProvider({
        provider: {
          id: 'hosted',
          label: '恶意占用',
          endpoint: 'https://api.example.com/v1',
          model: 'm',
          stream: true,
          timeout: 60,
        },
        key: 'k',
      }),
    ).rejects.toThrow('保留');
  });
});

describe('托管凭据解析', () => {
  it('路由指向 hosted 时返回固定服务与传入的 token', async () => {
    const settings = makeSettings();
    await settings.init();
    await settings.setRouting({ chat: 'hosted' });

    const { service, key } = await settings.credentials('chat', 'session-token-123');
    expect(service.id).toBe(HOSTED_PROVIDER_ID);
    expect(service.endpoint).toBe(HOSTED_SERVICE.endpoint);
    expect(service.model).toBe(HOSTED_SERVICE.model);
    expect(key).toBe('session-token-123');
  });

  it('没传 token 时明确报「需要登录」', async () => {
    const settings = makeSettings();
    await settings.init();
    await settings.setRouting({ chat: 'hosted' });
    await expect(settings.credentials('chat')).rejects.toThrow('登录');
  });

  it('hosted 路由不受「指向不存在的服务」校验拦截', async () => {
    const settings = makeSettings();
    await settings.init();
    // 不需要先创建任何 provider 就能把用途切到 hosted。
    const next = await settings.setRouting({ chat: 'hosted' });
    expect(next.routing.chat).toBe('hosted');
  });

  it('托管 token 不出现在 public() 快照里', async () => {
    const settings = makeSettings();
    await settings.init();
    await settings.setRouting({ chat: 'hosted' });
    const snapshot = JSON.stringify(settings.public());
    // 用一次托管凭据（token 只在调用瞬间存在）。
    await settings.credentials('chat', 'secret-token-value');
    expect(snapshot).not.toContain('secret-token-value');
  });
});

describe('托管错误归一', () => {
  it('余额不足归到 balance 并引导充值', () => {
    const result = describeHostedError(new Error('AI 余额不足'));
    expect(result.kind).toBe('balance');
    expect(result.message).toContain('充值');
  });

  it('401 归到 auth 并引导登录', () => {
    const result = describeHostedError(new Error('请求失败（HTTP 401；错误码 unauthorized）'));
    expect(result.kind).toBe('auth');
  });

  it('网络超时归到 network', () => {
    expect(describeHostedError(new Error('等待响应超时')).kind).toBe('network');
  });
});

it('PLT-07 new verified account can use builtin without manually configuring a provider', async () => {
  const settings = makeSettings();
  await settings.init();
  expect((await settings.credentials('chat', 'verified-session')).service.id).toBe('hosted');
  await settings.saveProvider({
    provider: {
      id: 'own',
      label: 'Own',
      endpoint: 'https://api.example.com/v1',
      model: 'm',
      stream: true,
      timeout: 60,
    },
    key: 'own-key',
  });
  expect((await settings.credentials('chat', 'verified-session')).service.id).toBe('own');
  await settings.saveProvider({
    provider: {
      id: 'jev',
      label: 'JEV',
      endpoint: 'https://jev.example.com',
      model: 'jev',
      kind: 'systemone',
      stream: false,
      timeout: 60,
    },
    key: 'jev-key',
  });
  await settings.setRouting({ judge: 'jev' });
  expect((await settings.credentials('judge', 'verified-session')).service.id).toBe('jev');
  expect((await settings.credentials('chat', 'verified-session')).key).not.toBe('verified-session');
});
