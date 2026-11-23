import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import { validateKey, type SafeStorageLike } from '@zznote/ai';
import { isErrno, writeFileAtomic } from '@zznote/core';
import type { AgentDataProvider } from '@zznote/shared';

let storage: SafeStorageLike | undefined;
let directory: string;
const keys = new Map<AgentDataProvider, Buffer>();
const saving = new Set<AgentDataProvider>();
const providers = {
  brave: { file: 'agent-search-key', env: 'ZZNOTE_BRAVE_SEARCH_API_KEY' },
  weather: { file: 'agent-weather-key', env: 'ZZNOTE_OPEN_METEO_API_KEY' },
  stocks: { file: 'agent-stocks-key', env: 'ZZNOTE_TWELVE_DATA_API_KEY' },
} satisfies Record<AgentDataProvider, { file: string; env: string }>;

export async function initAgentWebSettings(
  userData: string,
  safeStorage: SafeStorageLike,
): Promise<void> {
  storage = safeStorage;
  directory = userData;
  keys.clear();
  await Promise.all(
    (Object.keys(providers) as AgentDataProvider[]).map(async (provider) => {
      const data = await readFile(path.join(userData, providers[provider].file)).catch(
        () => undefined,
      );
      if (data) keys.set(provider, data);
    }),
  );
}

function environmentKey(provider: AgentDataProvider): string {
  return process.env[providers[provider].env]?.trim() ?? '';
}

export function agentWebStatus(provider: AgentDataProvider = 'brave') {
  const managed = Boolean(environmentKey(provider));
  return {
    managed,
    configured: managed || keys.has(provider),
    secure:
      storage?.getSelectedStorageBackend?.() !== 'basic_text' &&
      storage?.isEncryptionAvailable() === true,
  };
}

export async function saveAgentWebKey(raw: string, provider: AgentDataProvider = 'brave') {
  if (saving.has(provider)) throw new Error('正在保存数据源设置。');
  if (environmentKey(provider)) throw new Error('数据源密钥由启动环境提供。');
  const file = path.join(directory, providers[provider].file);
  saving.add(provider);
  try {
    const key = validateKey(raw.trim());
    if (!key) {
      await rm(file, { force: true });
      keys.delete(provider);
    } else {
      if (!storage || !agentWebStatus(provider).secure) throw new Error('系统安全存储不可用。');
      const encrypted = storage.encryptString(key);
      await writeFileAtomic(file, encrypted);
      keys.set(provider, encrypted);
    }
    return agentWebStatus(provider);
  } catch (error) {
    if (isErrno(error, 'EACCES') || isErrno(error, 'EPERM')) {
      throw new Error('无法更新联网搜索设置，请检查应用数据目录的权限。', { cause: error });
    }
    throw error;
  } finally {
    saving.delete(provider);
  }
}

export function agentWebKey(provider: AgentDataProvider = 'brave'): string {
  const fromEnvironment = environmentKey(provider);
  if (fromEnvironment) return fromEnvironment;
  const savedKey = keys.get(provider);
  if (!savedKey) return '';
  if (!storage || !agentWebStatus(provider).secure)
    throw new Error('无法访问数据源密钥，请检查系统安全存储。');
  try {
    return storage.decryptString(savedKey);
  } catch {
    throw new Error('无法读取数据源密钥，请在 AI 设置中重新填写。');
  }
}
