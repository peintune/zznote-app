import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({ directory: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => config.directory, getVersion: () => 'test', isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (plain: string) => Buffer.from('encrypted:' + plain),
    decryptString: (encrypted: Buffer) => {
      const value = encrypted.toString('utf8');
      if (!value.startsWith('encrypted:')) throw new Error('invalid ciphertext');
      return value.slice(10);
    },
  },
}));
vi.mock('@zznote/platform', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@zznote/platform');
  return {
    ...actual,
    MachineIdentity: class {
      async tryGet() {
        return 'a'.repeat(64);
      }
    },
  };
});
afterEach(async () => {
  if (config.directory) await rm(config.directory, { recursive: true, force: true });
  vi.resetModules();
});
it('PLT-06 restores base64-encoded encrypted session from disk after restart', async () => {
  config.directory = await mkdtemp(path.join(tmpdir(), 'zzsession-'));
  const session = { token: 'session-only-in-main', email: 'test@example.com', expiresAt: '' };
  await writeFile(
    path.join(config.directory, 'session.enc'),
    Buffer.from('encrypted:' + JSON.stringify(session)).toString('base64'),
  );
  const { startAccountService } = await import('../src/main/account-init');
  const service = startAccountService();
  expect((await service.init()).signedIn).toBe(true);
  expect(service.hostedToken()).toBe(session.token);
});
