/**
 * AI 设置的 IPC 边界（AI-09）。
 *
 * 这个文件测的不是「设置能不能存」，而是**两条安全边界**：
 *
 * 1. **密钥只进不出**：`PublicSettings` 里永远没有密钥，连加密后的
 *    base64 都没有。这条靠 `AiSettings.public()` 的字段裁剪 + IPC 契约的
 *    `.strict()` 双重保证，但它是「以后有人图方便加个字段就破」的那种，
 *    所以要有断言盯着。
 * 2. **端点校验不放过危险输入**：明文 HTTP、带账号密码的 URL、
 *    带查询串的地址都必须拒绝（后者可能夹带 token）。
 *
 * 用内存 `SafeStorageLike` 替身：真实 `safeStorage` 依赖 Electron，
 * 而这些断言与具体加密实现无关。
 */

import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AiSettings, resolveEndpoint } from '../src/index';
import type { SafeStorageLike } from '../src/index';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let dir: string;

/** 假的安全存储：可切换可用性，加密只是加前缀（够验证「不是明文」）。 */
function fakeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (encrypted) => encrypted.toString('utf8').replace(/^enc:/, ''),
  };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'zzai09-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const PROVIDER = {
  id: 'default',
  label: 'DeepSeek',
  endpoint: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  stream: true,
  timeout: 120,
};

describe('密钥只进不出', () => {
  it('public() 不含密钥，只有 hasKey', async () => {
    const settings = new AiSettings(dir, fakeStorage());
    await settings.init();
    await settings.saveProvider({ provider: PROVIDER, key: 'sk-secret-value' });

    const pub = settings.public();
    const serialized = JSON.stringify(pub);

    expect(serialized).not.toContain('sk-secret-value');
    // 连加密后的形态也不该出现（renderer 不需要解密能力）。
    expect(serialized).not.toContain('enc:');
    expect(pub.providers[0]?.hasKey).toBe(true);

    // 字段清单固定，多一个就是泄露面。`kind`（AI-14）是服务协议，不涉及密钥。
    expect(Object.keys(pub.providers[0] ?? {}).sort()).toEqual([
      'endpoint',
      'hasKey',
      'id',
      'kind',
      'label',
      'model',
      'stream',
      'timeout',
    ]);
  });

  it('内存模式（sessionOnly）不落盘密钥', async () => {
    const settings = new AiSettings(dir, fakeStorage());
    await settings.init();
    await settings.saveProvider({ provider: PROVIDER, key: 'sk-session', sessionOnly: true });

    const disk = readFileSync(path.join(dir, 'ai-settings.json'), 'utf8');
    expect(disk).not.toContain('sk-session');
    // 但 hasKey 要能报告「本次运行有密钥」。
    expect(settings.public().providers[0]?.hasKey).toBe(true);
  });

  it('安全存储不可用时，默认加密保存会失败（不静默降级成明文）', async () => {
    const settings = new AiSettings(dir, fakeStorage(false));
    await settings.init();

    // 这是关键：不能因为存不了就悄悄存明文。
    await expect(settings.saveProvider({ provider: PROVIDER, key: 'sk-plain' })).rejects.toThrow(
      /安全存储/,
    );

    // 勾了 sessionOnly 才能继续（用户明确接受「重启后要重输」）。
    await expect(
      settings.saveProvider({ provider: PROVIDER, key: 'sk-plain', sessionOnly: true }),
    ).resolves.toBeDefined();
  });

  it('落盘文件里没有明文密钥', async () => {
    const settings = new AiSettings(dir, fakeStorage());
    await settings.init();
    await settings.saveProvider({ provider: PROVIDER, key: 'sk-disk-check' });

    const disk = readFileSync(path.join(dir, 'ai-settings.json'), 'utf8');
    expect(disk).not.toContain('sk-disk-check');
  });
});

describe('端点校验', () => {
  it('基础地址补全 /v1/chat/completions', () => {
    expect(resolveEndpoint('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/chat/completions',
    );
  });

  it('已经带 /v1 的补 /chat/completions', () => {
    expect(resolveEndpoint('https://api.deepseek.com/v1')).toBe(
      'https://api.deepseek.com/v1/chat/completions',
    );
  });

  it('纠正常见的少一个 s', () => {
    expect(resolveEndpoint('https://x.com/v1/chat/completion')).toBe(
      'https://x.com/v1/chat/completions',
    );
  });

  it('拒绝明文 HTTP（非本机）', () => {
    expect(() => resolveEndpoint('http://api.deepseek.com')).toThrow();
  });

  it('本机地址允许 HTTP（本地 Ollama）', () => {
    expect(() => resolveEndpoint('http://127.0.0.1:11434/v1')).not.toThrow();
  });

  it('拒绝带账号密码的地址', () => {
    // `https://user:pass@host` 会把凭据发到日志里。
    expect(() => resolveEndpoint('https://user:pass@api.example.com')).toThrow();
  });

  it('拒绝带查询串的地址（可能夹带 token）', () => {
    expect(() => resolveEndpoint('https://api.example.com/v1?key=secret')).toThrow();
  });
});
