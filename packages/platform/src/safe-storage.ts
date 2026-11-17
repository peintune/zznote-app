/**
 * 加密存储的最小接口（PLT-03）。
 *
 * 与 Electron 解耦：`packages/platform` 要能在测试里跑，
 * 所以只声明形状，由主进程注入 `safeStorage` 的实现。
 *
 * ## `basic_text` 必须当作**不可用**
 *
 * Linux 上 `safeStorage` 可能退化成 `basic_text` 后端——那是**明文**，
 * 用它「加密」等于把凭证以 base64 存盘。所以接口里保留
 * `getSelectedStorageBackend()` 让调用方能识别这种情况。
 */

/** 加密存储（Electron `safeStorage` 的子集）。 */
export interface SafeStorageLike {
  /** 系统安全后端是否真的可用。 */
  isEncryptionAvailable(): boolean;
  /** 后端名（Linux 上可能是 `basic_text`）。 */
  getSelectedStorageBackend?(): string;
  /** 加密。 */
  encryptString(plain: string): Buffer;
  /** 解密。 */
  decryptString(encrypted: Buffer): string;
}
