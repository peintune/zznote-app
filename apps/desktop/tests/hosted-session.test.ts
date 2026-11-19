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
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer private-hosted-session');
    return new Response(
      'data: {"choices":[{"delta":{"content":"回答"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await generateText([{ role: 'user', content: 'test' }])).toBe('回答');
  expect(JSON.stringify(aiSettings()!.public())).not.toContain('private-hosted-session');
  await account.logout();
  fetcher.mockClear();
  await expect(generateText([{ role: 'user', content: 'test' }])).rejects.toThrow('登录');
  expect(fetcher).not.toHaveBeenCalled();
});
