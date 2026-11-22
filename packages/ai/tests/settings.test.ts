/**
 * 配置与密钥存储（AI-01）。
 *
 * 重点在**密钥不外泄**与**安全存储不可用时不静默降级**：
 * 这两条错了会直接导致用户的 API Key 以明文躺在磁盘上。
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { AiSettings, validateKey, validateProvider, type SafeStorageLike } from '../src/index';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-ai-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 内存版 safeStorage（反转字节即可，只为验证「加密后才落盘」）。 */
function memoryStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from([...Buffer.from(plain)].reverse()),
    decryptString: (encrypted) => Buffer.from([...encrypted].reverse()).toString(),
  };
}

const provider = {
  id: 'deepseek',
  label: 'DeepSeek',
  endpoint: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  stream: true,
  timeout: 300,
};

describe('validateProvider', () => {
  it('规范化端点', () => {
    expect(validateProvider(provider).endpoint).toBe(
      'https://api.deepseek.com/v1/chat/completions',
    );
  });

  it('拒绝超时越界', () => {
    expect(() => validateProvider({ ...provider, timeout: 10 })).toThrow('30–600');
    expect(() => validateProvider({ ...provider, timeout: 900 })).toThrow('30–600');
    expect(() => validateProvider({ ...provider, timeout: 300.5 })).toThrow('30–600');
  });

  it('拒绝空模型或超长模型名', () => {
    expect(() => validateProvider({ ...provider, model: '  ' })).toThrow('模型名称');
    expect(() => validateProvider({ ...provider, model: 'x'.repeat(201) })).toThrow('模型名称');
  });

  it('拒绝非布尔 stream', () => {
    expect(() => validateProvider({ ...provider, stream: 'yes' })).toThrow('响应模式');
  });

  it('label 缺省时用 id', () => {
    const result = validateProvider({ ...provider, label: '' });
    expect(result.label).toBe('deepseek');
  });
});

describe('validateKey', () => {
  it('拒绝控制字符（防止 header 注入）', () => {
    expect(() => validateKey('sk-abc\nX-Injected: 1')).toThrow('格式无效');
    expect(() => validateKey('sk-\u0000')).toThrow('格式无效');
  });

  it('拒绝超长密钥', () => {
    expect(() => validateKey('x'.repeat(4097))).toThrow('格式无效');
  });
});

describe('AiSettings 的密钥处理', () => {
  it('首次运行返回空配置而不报错', async () => {
    const settings = await new AiSettings(tempDir(), memoryStorage()).init();
    expect(settings.providers).toEqual([]);
    expect(settings.error).toBe('');
  });

  it('密钥加密后才落盘，文件里没有明文', async () => {
    const dir = tempDir();
    const settings = new AiSettings(dir, memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, key: 'sk-super-secret' });

    const raw = readFileSync(path.join(dir, 'ai-settings.json'), 'utf8');
    expect(raw).not.toContain('sk-super-secret');
    expect(raw).toContain('encryptedKey');
  });

  it('对外返回对象不含 encryptedKey，只给 hasKey', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    const saved = await settings.saveProvider({ provider, key: 'sk-1' });
    expect(saved.providers[0]!.hasKey).toBe(true);
    expect(Object.keys(saved.providers[0]!)).not.toContain('encryptedKey');
  });

  it('能取回密钥', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, key: 'sk-round-trip' });
    const credentials = await settings.credentials('chat');
    expect(credentials.key).toBe('sk-round-trip');
    expect(credentials.service.model).toBe('deepseek-flash');
  });

  it('安全存储不可用时拒绝保存（不静默降级）', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage(false));
    await settings.init();
    // 这是关键：Linux 的 basic_text 后端等于明文，绝不能悄悄存。
    await expect(settings.saveProvider({ provider, key: 'sk-1' })).rejects.toThrow(
      '仅本次运行保存密钥',
    );
  });

  it('安全存储不可用时可以只存内存', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage(false));
    await settings.init();
    const saved = await settings.saveProvider({ provider, key: 'sk-mem', sessionOnly: true });
    expect(saved.providers[0]!.hasKey).toBe(true);
    // 内存里的密钥能取出来用。
    expect((await settings.credentials('chat')).key).toBe('sk-mem');
  });

  it('clearKey 清掉密钥', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, key: 'sk-1' });
    const cleared = await settings.saveProvider({ provider, clearKey: true });
    expect(cleared.providers[0]!.hasKey).toBe(false);
  });

  it('revision 不一致时拒绝（乐观锁）', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    const first = await settings.saveProvider({ provider, key: 'sk-1' });
    await expect(
      settings.saveProvider({
        provider: { ...provider, model: 'other' },
        revision: first.revision - 1,
      }),
    ).rejects.toThrow('已更新');
  });

  it('重启后能读回配置与密钥', async () => {
    const dir = tempDir();
    const first = new AiSettings(dir, memoryStorage());
    await first.init();
    await first.saveProvider({ provider, key: 'sk-persist' });

    const second = new AiSettings(dir, memoryStorage());
    await second.init();
    expect((await second.credentials('chat')).key).toBe('sk-persist');
  });
});

describe('按用途分档', () => {
  it('第一个 provider 自动成为所有用途的默认', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    const saved = await settings.saveProvider({ provider, sessionOnly: true, key: 'k' });
    expect(saved.routing).toEqual({
      chat: 'deepseek',
      judge: 'deepseek',
      complete: 'deepseek',
      organize: 'deepseek',
    });
  });

  it('可以让 judge 用便宜模型', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, sessionOnly: true, key: 'k' });
    await settings.saveProvider({
      provider: { ...provider, id: 'cheap', model: 'cheap-model' },
      sessionOnly: true,
      key: 'k2',
    });
    const routed = await settings.setRouting({ judge: 'cheap' });
    expect(routed.routing.judge).toBe('cheap');
    expect((await settings.credentials('judge')).service.model).toBe('cheap-model');
    // chat 仍是强模型。
    expect((await settings.credentials('chat')).service.model).toBe('deepseek-flash');
  });

  it('用途没配时退回第一个 provider', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, sessionOnly: true, key: 'k' });
    // complete 从没配过，但不应报错——「只配一个服务」是最常见用法。
    expect((await settings.credentials('complete')).service.id).toBe('deepseek');
  });

  it('指向不存在的 provider 会被拒绝', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await expect(settings.setRouting({ chat: 'nope' })).rejects.toThrow('不存在');
  });

  it('删除 provider 会修掉指向它的路由', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, sessionOnly: true, key: 'k' });
    await settings.saveProvider({
      provider: { ...provider, id: 'second' },
      sessionOnly: true,
      key: 'k2',
    });
    await settings.setRouting({ chat: 'second' });

    const after = await settings.removeProvider('second');
    expect(after.routing.chat).toBe('deepseek');
    expect(after.providers.map((item) => item.id)).toEqual(['deepseek']);
  });
});

describe('缺少配置时的提示', () => {
  it('没有自配 provider 时默认内置 AI，未登录提示登录', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await expect(settings.credentials('chat')).rejects.toThrow('先登录账号');
  });

  it('需要 Key 但没配时报错', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider });
    await expect(settings.credentials('chat')).rejects.toThrow('API 密钥');
  });

  it('本机服务可以不配 Key', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({
      provider: { ...provider, endpoint: 'http://localhost:11434/v1', model: 'qwen2.5' },
    });
    // Ollama 默认无鉴权，不该强迫用户填一个假 Key。
    const credentials = await settings.credentials('chat');
    expect(credentials.key).toBe('');
    expect(credentials.service.model).toBe('qwen2.5');
  });
});
