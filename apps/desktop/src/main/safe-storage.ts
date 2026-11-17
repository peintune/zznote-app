/**
 * Electron `safeStorage` 的适配（PLT-03 / AI-08 共用）。
 *
 * 从 `account-init.ts` 抽出：AI 设置也要加密存密钥，两份重复实现
 * 迟早会不一致（而这类不一致的方向往往是「某一份忘了挡 basic_text」，
 * 结果就是明文落盘）。
 *
 * 唯一的实质判断在 `isEncryptionAvailable`：
 * **Linux 的 `basic_text` 后端等于明文**（Electron 用固定密钥加密，
 * 任何能读文件的人都能解），必须当作不可用——让用户勾「仅本次运行」，
 * 而不是悄悄降级成「看起来加密了」。
 */

import { safeStorage } from 'electron';

import type { SafeStorageLike } from '@zznote/ai';

import { logger } from './logger';

/** 把 Electron 的 safeStorage 适配成各包要的形状。 */
export function systemSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => {
      try {
        if (
          process.platform === 'linux' &&
          safeStorage.getSelectedStorageBackend() === 'basic_text'
        ) {
          return false;
        }
        return safeStorage.isEncryptionAvailable();
      } catch (error) {
        // 某些平台在 app ready 之前调用会抛错；当作不可用而不是崩掉。
        logger.warn('[safeStorage] 可用性探测失败', error);
        return false;
      }
    },
    getSelectedStorageBackend: () => {
      try {
        return process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'keychain';
      } catch {
        return 'unknown';
      }
    },
    encryptString: (plain) => safeStorage.encryptString(plain),
    decryptString: (encrypted) => safeStorage.decryptString(encrypted),
  };
}
