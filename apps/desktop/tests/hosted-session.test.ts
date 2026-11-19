import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { MachineIdentity, PlatformClient } from '@zznote/platform';
import { AccountService } from '../src/main/account-service';
import { installAccount } from '../src/main/account-state';
import {
  aiSettings,
  closeAiService,
  cancelHostedAi,
  generateText,
  initAiService,
  systemOneTarget,
} from '../src/main/ai-service';

let directory = '';
afterEach(async () => {
  closeAiService();
  vi.unstubAllGlobals();
  if (directory) await rm(directory, { recursive: true, force: true });
});
it('PLT-06 uses current main-process session for hosted generation and judge, never after logout', async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'zzhosted-'));
  const account = new AccountService({
    identity: new MachineIdentity(async () => '1234567890abcdef1234567890abcdef'),
    loadLicense: () => null,
    saveLicense: () => {},
    saveSession: () => {},
    loadSession: () => ({ token: 'private-hosted-session', email: 'a@b.com', expiresAt: '' }),
    licenseContext: {
      product: 'zznote',
      publicKey: 'missing',
      issuer: 'test',
      environment: 'test',
    },
    createClient: () =>
      new PlatformClient({
        product: 'zznote',
        baseUrl: 'https://example.test',
        appVersion: 'test',
        fetchImpl: async () => new Response('{}'),
      }),
  });
  await account.init();
  installAccount(account);
  await initAiService(directory, {
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.alloc(0),
    decryptString: () => '',
  });
  await aiSettings()!.setRouting({ chat: 'hosted' });
  expect(await systemOneTarget()).toBeNull();
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer private-hosted-session');
    return new Response(
      url.endsWith('/quote')
        ? JSON.stringify({ maxChargeMicros: 100 })
        : JSON.stringify({ type: 'delta', text: '回答' }) +
            '\n' +
            JSON.stringify({
              type: 'done',
              chargedMicros: 1,
              wallet: {
                availableMicros: 99,
                rechargedMicros: 100,
                reservedMicros: 0,
                spentMicros: 1,
              },
            }) +
            '\n',
    );
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await generateText([{ role: 'user', content: 'test' }])).toBe('回答');
  expect(JSON.stringify(aiSettings()!.public())).not.toContain('private-hosted-session');
  fetcher.mockImplementation(async (url, init) => {
    if (url.endsWith('/quote')) return new Response(JSON.stringify({ maxChargeMicros: 100 }));
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  });
  const running = generateText([{ role: 'user', content: 'pending' }]);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  cancelHostedAi();
  await expect(running).rejects.toThrow('登录');
  await account.logout();
  fetcher.mockClear();
  await expect(generateText([{ role: 'user', content: 'test' }])).rejects.toThrow('登录');
  expect(fetcher).not.toHaveBeenCalled();
});
