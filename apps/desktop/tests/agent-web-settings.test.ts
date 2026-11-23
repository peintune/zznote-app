import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import {
  agentWebKey,
  agentWebStatus,
  initAgentWebSettings,
  saveAgentWebKey,
} from '../src/main/agent-web-settings';

let data: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (data) await rm(data, { recursive: true, force: true });
});

it('persists only encrypted key bytes, exposes status, and supports removal', async () => {
  data = await mkdtemp(path.join(tmpdir(), 'zz-agent-web-'));
  vi.stubEnv('ZZNOTE_BRAVE_SEARCH_API_KEY', '');
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: vi.fn(() => Buffer.from('encrypted-test-bytes')),
    decryptString: vi.fn(() => 'test-search-key'),
  };
  await initAgentWebSettings(data, safeStorage);
  expect(agentWebStatus()).toEqual({ configured: false, managed: false, secure: true });
  expect(await saveAgentWebKey('test-search-key')).toEqual({
    configured: true,
    managed: false,
    secure: true,
  });
  expect(await readFile(path.join(data, 'agent-search-key'), 'utf8')).toBe('encrypted-test-bytes');
  expect(agentWebKey()).toBe('test-search-key');
  await initAgentWebSettings(data, safeStorage);
  expect(agentWebKey()).toBe('test-search-key');
  await saveAgentWebKey('');
  expect(agentWebStatus().configured).toBe(false);
  expect(agentWebKey()).toBe('');
});

it('isolates provider credentials and applies a managed key only to its provider', async () => {
  data = await mkdtemp(path.join(tmpdir(), 'zz-agent-providers-'));
  vi.stubEnv('ZZNOTE_BRAVE_SEARCH_API_KEY', '');
  vi.stubEnv('ZZNOTE_OPEN_METEO_API_KEY', 'managed-weather-key');
  vi.stubEnv('ZZNOTE_TWELVE_DATA_API_KEY', '');
  const decryptString = vi.fn(() => 'stored-stocks-key');
  await initAgentWebSettings(data, {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from('encrypted-stocks-bytes'),
    decryptString,
  });
  expect(agentWebStatus()).toMatchObject({ configured: false });
  expect(agentWebStatus('weather')).toMatchObject({ configured: true, managed: true });
  expect(await saveAgentWebKey('stored-stocks-key', 'stocks')).toMatchObject({
    configured: true,
    managed: false,
  });
  expect(await readFile(path.join(data, 'agent-stocks-key'), 'utf8')).toBe(
    'encrypted-stocks-bytes',
  );
  expect(agentWebKey('weather')).toBe('managed-weather-key');
  expect(decryptString).not.toHaveBeenCalled();
  expect(agentWebKey('stocks')).toBe('stored-stocks-key');
  await expect(saveAgentWebKey('', 'weather')).rejects.toThrow('启动环境');
});
