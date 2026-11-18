/**
 * 判定服务（`systemone`）在配置层的行为（AI-14）。
 *
 * 从 `settings.test.ts` 拆出来：原文件加上这一组超过 400 行上限。
 * 夹具（临时目录、内存版 safeStorage）在两个文件里各写一份——共享夹具文件会让
 * 两边互相牵连，而这几行不值得。
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { AiSettings, validateProvider, type SafeStorageLike } from '../src/index';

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

describe('判定服务（systemone，AI-14）', () => {
  const jev = {
    id: 'jev',
    label: 'JEV',
    endpoint: 'https://gw.example.com/v1',
    model: 'jev-1.14',
    stream: true, // 故意传 true：判定服务没有流，必须被改成 false
    timeout: 60,
    kind: 'systemone' as const,
  };

  async function withChat() {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider, sessionOnly: true, key: 'k-chat' });
    return settings;
  }

  it('两个服务共存：回答走聊天服务，判定自动指向判定服务', async () => {
    const settings = await withChat();
    const saved = await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k-jev' });
    expect(saved.providers.map((item) => item.id).sort()).toEqual(['deepseek', 'jev']);
    expect(saved.routing).toEqual({
      chat: 'deepseek',
      judge: 'jev',
      complete: 'deepseek',
      organize: 'deepseek',
    });
    const judge = await settings.credentials('judge');
    expect(judge.service.model).toBe('jev-1.14');
    expect(judge.service.kind).toBe('systemone');
    expect(judge.service.endpoint).toBe('https://gw.example.com/v1/systemone');
    expect(judge.key).toBe('k-jev');
    const chat = await settings.credentials('chat');
    expect(chat.service.model).toBe('deepseek-flash');
    expect(chat.service.kind).toBe('chat');
  });

  it('判定服务强制非流式，不信任调用方', async () => {
    const settings = await withChat();
    const saved = await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k' });
    expect(saved.providers.find((item) => item.id === 'jev')?.stream).toBe(false);
  });

  it('判定服务不能当回答、补全、整理的服务', async () => {
    const settings = await withChat();
    await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k' });
    for (const purpose of ['chat', 'complete', 'organize'] as const) {
      await expect(settings.setRouting({ [purpose]: 'jev' })).rejects.toThrow(
        '只能用于「证据判定」',
      );
    }
    // judge 本身允许。
    await expect(settings.setRouting({ judge: 'jev' })).resolves.toBeDefined();
  });

  it('只配了判定服务时：判定能用，回答明确报「请先配置」而不是发去判定接口', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    const saved = await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k' });
    expect(saved.routing.judge).toBe('jev');
    // 判定服务不占生成用途。
    expect(saved.routing.chat).toBe('');
    await expect(settings.credentials('chat')).rejects.toThrow('请先在设置');
    expect((await settings.credentials('judge')).service.kind).toBe('systemone');
  });

  it('先配判定服务、再配聊天服务：聊天服务接管生成用途，judge 保留判定服务', async () => {
    const settings = new AiSettings(tempDir(), memoryStorage());
    await settings.init();
    await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k1' });
    const saved = await settings.saveProvider({ provider, sessionOnly: true, key: 'k2' });
    expect(saved.routing).toEqual({
      chat: 'deepseek',
      judge: 'jev',
      complete: 'deepseek',
      organize: 'deepseek',
    });
  });

  it('已经有判定服务时，再加一个判定服务不会抢走 judge', async () => {
    const settings = await withChat();
    await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k' });
    const saved = await settings.saveProvider({
      provider: { ...jev, id: 'jev2', model: 'jev-1.15' },
      sessionOnly: true,
      key: 'k2',
    });
    expect(saved.routing.judge).toBe('jev');
  });

  it('删除判定服务：judge 回退到聊天服务，而不是留空或落到别的判定服务上', async () => {
    const settings = await withChat();
    await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k' });
    const after = await settings.removeProvider('jev');
    expect(after.routing.judge).toBe('deepseek');
    expect((await settings.credentials('judge')).service.kind).toBe('chat');
  });

  it('删除聊天服务：生成用途不会回退到判定服务', async () => {
    const settings = await withChat();
    await settings.saveProvider({ provider: jev, sessionOnly: true, key: 'k' });
    const after = await settings.removeProvider('deepseek');
    expect(after.routing.chat).toBe('');
    expect(after.routing.complete).toBe('');
    expect(after.routing.judge).toBe('jev');
    await expect(settings.credentials('chat')).rejects.toThrow('请先在设置');
  });

  it('不能改已有服务的类型', async () => {
    const settings = await withChat();
    await expect(
      settings.saveProvider({
        provider: { ...provider, kind: 'systemone' },
        sessionOnly: true,
      }),
    ).rejects.toThrow('不能修改已有服务的类型');
  });

  it('拒绝未知类型与聊天地址', async () => {
    expect(() => validateProvider({ ...provider, kind: 'rerank' })).toThrow('服务类型无效');
    expect(() =>
      validateProvider({
        ...jev,
        endpoint: 'https://gw.example.com/v1/chat/completions',
      }),
    ).toThrow('不是聊天接口');
  });

  it('旧配置（没有 kind 字段）读取后按聊天服务处理，且各用途仍能取到它', async () => {
    const dir = tempDir();
    // 用本机地址：本机服务不要求密钥，旧配置里本来也没有密钥字段。
    const legacy = {
      revision: 3,
      providers: [
        {
          id: 'default',
          label: 'Ollama',
          endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
          model: 'qwen',
          stream: true,
          timeout: 120,
        },
      ],
      routing: { chat: 'default', judge: 'default', complete: 'default', organize: 'default' },
    };
    writeFileSync(path.join(dir, 'ai-settings.json'), JSON.stringify(legacy));
    const settings = new AiSettings(dir, memoryStorage());
    const loaded = await settings.init();

    expect(loaded.providers[0]?.kind).toBe('chat');
    for (const purpose of ['chat', 'judge', 'complete', 'organize'] as const) {
      const { service } = await settings.credentials(purpose);
      expect(service.kind, purpose).toBe('chat');
      expect(service.id, purpose).toBe('default');
    }
  });

  it('磁盘上的路由被手改成「回答指向判定服务」：取凭据时跳过它，不会把回答发去 /systemone', async () => {
    const dir = tempDir();
    const stored = {
      revision: 5,
      providers: [
        {
          id: 'jev',
          label: 'JEV',
          endpoint: 'http://127.0.0.1:9000/v1/systemone',
          model: 'jev-1.14',
          stream: false,
          timeout: 60,
          kind: 'systemone',
        },
        {
          id: 'local',
          label: 'Ollama',
          endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
          model: 'qwen',
          stream: true,
          timeout: 120,
          kind: 'chat',
        },
      ],
      // 非法状态：聊天与补全都指向了判定服务（UI 与 setRouting 都拦着，但文件可以被手改）。
      routing: { chat: 'jev', judge: 'jev', complete: 'jev', organize: '' },
    };
    writeFileSync(path.join(dir, 'ai-settings.json'), JSON.stringify(stored));
    const settings = new AiSettings(dir, memoryStorage());
    await settings.init();

    for (const purpose of ['chat', 'complete', 'organize'] as const) {
      const { service } = await settings.credentials(purpose);
      expect(service.kind, purpose).toBe('chat');
      expect(service.id, purpose).toBe('local');
    }
    // 判定本身仍然用判定服务。
    expect((await settings.credentials('judge')).service.id).toBe('jev');
  });

  it('密钥仍然不出现在公开快照里（新增 kind 字段没有带出密钥）', async () => {
    const settings = await withChat();
    const saved = await settings.saveProvider({
      provider: jev,
      sessionOnly: true,
      key: 'k-secret',
    });
    expect(JSON.stringify(saved)).not.toContain('k-secret');
    expect(Object.keys(saved.providers[0] ?? {}).sort()).toEqual([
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
});
