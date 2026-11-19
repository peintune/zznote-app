/**
 * 账号服务的启动接线（PLT-03）。
 *
 * 三件事只有主进程能做：
 * 1. 用 `safeStorage` 加密存会话 token（明文落盘等于泄露账号）；
 * 2. 从 `userData` 读写授权与会话；
 * 3. 构造 `PlatformClient`。
 *
 * ## token 的存储策略
 *
 * `safeStorage` 可用 → 加密后存文件；不可用（Linux 的 `basic_text`）→ **不落盘**，
 * 只保留在内存里（本次运行有效）。与 AI 的 API Key 同样的取舍：
 * 明文存账号凭证比「每次重登」糟糕得多。
 */

import { app, safeStorage } from 'electron';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  MachineIdentity,
  PlatformClient,
  type License,
  type SafeStorageLike,
  type Session,
} from '@zznote/platform';

import { AccountService } from './account-service';
import { installAccount } from './account-state';

/** 平台基地址（发布时由 `config.release.json` 覆盖）。 */
const PLATFORM_BASE = 'https://supabase-proxy.runjam.app/functions/v1/platform';

/** 授权文件名。 */
const LICENSE_FILE = 'device-pro.json';
/** 会话文件名。 */
const SESSION_FILE = 'session.enc';

/** 把 Electron 的 safeStorage 适配成平台包要的形状。 */
function storage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => {
      // `basic_text` 等于明文，必须当作不可用。
      if (
        process.platform === 'linux' &&
        safeStorage.getSelectedStorageBackend() === 'basic_text'
      ) {
        return false;
      }
      return safeStorage.isEncryptionAvailable();
    },
    getSelectedStorageBackend: () =>
      process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'keychain',
    encryptString: (plain) => safeStorage.encryptString(plain),
    decryptString: (encrypted) => safeStorage.decryptString(encrypted),
  };
}

/** 读 JSON 文件（失败返回 null）。 */
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** 原子写（0600）。 */
function writeAtomic(file: string, content: string): void {
  const temp = `${file}.tmp`;
  writeFileSync(temp, content, { mode: 0o600 });
  renameSync(temp, file);
}

/**
 * 会话的内存缓存。
 *
 * `safeStorage` 不可用时只存在这里，进程退出即丢失。
 */
let memorySession: Session | null = null;

/** 启动账号服务。 */
export function startAccountService(): AccountService {
  const userData = app.getPath('userData');
  const licensePath = path.join(userData, LICENSE_FILE);
  const sessionPath = path.join(userData, SESSION_FILE);
  const secure = storage();

  const service = new AccountService({
    identity: new MachineIdentity(),
    createClient: (token) =>
      new PlatformClient({
        baseUrl: PLATFORM_BASE,
        product: 'zznote',
        appVersion: app.getVersion(),
        ...(token ? { token } : {}),
      }),
    loadLicense: () => readJson<License>(licensePath),
    saveLicense: (license) => {
      if (license === null) {
        // 清除：写空文件而不是删——保持「文件存在表示用户操作过」。
        if (existsSync(licensePath)) writeAtomic(licensePath, 'null');
        return;
      }
      writeAtomic(licensePath, JSON.stringify(license));
    },
    loadSession: () => {
      if (memorySession) return memorySession;
      if (!secure.isEncryptionAvailable()) return null;
      try {
        const encrypted = readFileSync(sessionPath);
        const plain = secure.decryptString(Buffer.from(encrypted.toString('utf8'), 'base64'));
        const parsed = JSON.parse(plain) as Session;
        memorySession = parsed;
        return parsed;
      } catch {
        return null;
      }
    },
    saveSession: (session) => {
      memorySession = session;
      if (session === null) {
        if (existsSync(sessionPath)) writeAtomic(sessionPath, '');
        return;
      }
      // 安全存储不可用时**不落盘**：明文存账号凭证比「每次重登」更糟。
      if (!secure.isEncryptionAvailable()) return;
      try {
        writeAtomic(sessionPath, secure.encryptString(JSON.stringify(session)).toString('base64'));
      } catch {
        // 写失败不影响本次运行（内存里还有）。
      }
    },
    licenseContext: {
      // 公钥在发布时由 `config.release.json` 注入；这里用占位并在缺失时视为「无授权」。
      publicKey: readReleasePublicKey() ?? 'missing-public-key',
      product: 'zznote',
      environment: app.isPackaged ? 'prod' : 'demo',
      issuer: 'runjam-platform',
    },
  });

  installAccount(service);
  return service;
}

/**
 * 读发布公钥。
 *
 * 从 `resources/config.release.json` 读（打包时由 `prepare-release` 生成）。
 * 读不到时返回 null → 所有授权验签失败 → 用户是免费版。
 * 这是**安全的失败方向**：公钥缺失不该让任何人变成 Pro。
 */
function readReleasePublicKey(): string | null {
  try {
    const file = path.join(process.resourcesPath ?? '', 'config.release.json');
    const config = readJson<{ ed25519PublicKey?: unknown }>(file);
    const key = config?.ed25519PublicKey;
    return typeof key === 'string' && key !== '' ? key : null;
  } catch {
    return null;
  }
}
