/**
 * 设备指纹（PLT-02，从 pasteguana `machine-identity.js` 移植）。
 *
 * ## 隐私要求（硬性规则 13）
 *
 * **原始机器标识绝不上传**。旧版 pasteguana 直接上传了 machineId——这次要改掉。
 * 做法是双层哈希：
 *
 * ```
 * 原始 UUID（本机，如 IOPlatformUUID）
 *   → sha256("zznote.machine.v1\0" + platform + "\0" + 原始值)
 *   → 64 位 hex（这个才发给服务端）
 * ```
 *
 * 哈希里带产品名与版本，所以**同一个机器在 pasteguana 与 zznote 下的指纹不同**，
 * 跨产品无法关联用户。
 *
 * ## 为什么要读 OS 的机器 UUID 而不是自己生成随机值
 *
 * 随机值在重装后丢失，用户会「买了 Pro 又变免费」。OS UUID 在重装后才变，
 * 这是「换机」的自然边界。代价是少数情况下会误判（换主板），那种情况走「恢复购买」。
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** 指纹前缀（含版本；改格式要 +1）。 */
export const FINGERPRINT_PREFIX = 'zznote.machine.v1';

/** 读不到机器标识时抛这个（界面据此提示「免费功能仍可用」）。 */
export class MachineIdentityError extends Error {
  constructor(
    message = '无法读取本机设备标识，暂不能购买或恢复 Pro。免费功能和 AI 账号仍可使用。',
  ) {
    super(message);
    this.name = 'MachineIdentityError';
  }
}

/**
 * 由原始标识算指纹。
 *
 * 输入必须是 32 位 hex（去掉连字符的 UUID）。全 0 / 全 f 视为无效——
 * 那是「读到了但没读到真值」的典型表现（虚拟机、权限不足）。
 */
export function fingerprint(stable: string, platform: string = process.platform): string {
  // 归一化后再校验与哈希：**必须用同一个值**。
  //
  // 早先校验用 `compact`（去连字符）、哈希用 `stable.trim().toLowerCase()`（保留连字符），
  // 于是 `A-B` 与 `AB` 校验时都合法、哈希却不同 → 同一台机器产出两个指纹，
  // 表现为「买完 Pro 变免费」（单测抓到的）。
  const normalized = stable.trim().toLowerCase().replace(/-/g, '');
  if (!/^[a-f0-9]{32}$/.test(normalized) || /^(?:0+|f+)$/.test(normalized)) {
    throw new MachineIdentityError();
  }
  return createHash('sha256')
    .update(`${FINGERPRINT_PREFIX}\0${platform}\0${normalized}`)
    .digest('hex');
}

/** 读原始机器标识的实现（可按平台注入，便于测试）。 */
export type RawIdentityReader = () => Promise<string>;

/**
 * 读本机的原始标识。
 *
 * 三个平台各一套命令。都设了 3 秒超时：这些命令在异常情况下可能挂住，
 * 而「启动时卡 30 秒」比「拿不到指纹」糟糕得多。
 */
export const readRawIdentity: RawIdentityReader = async () => {
  const options = {
    encoding: 'utf8' as const,
    timeout: 3000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  };

  if (process.platform === 'darwin') {
    const { stdout } = await run(
      '/usr/sbin/ioreg',
      ['-rd1', '-c', 'IOPlatformExpertDevice'],
      options,
    );
    const value = /"IOPlatformUUID"\s*=\s*"([a-f0-9-]+)"/i.exec(stdout)?.[1];
    if (!value) throw new MachineIdentityError();
    return value;
  }

  if (process.platform === 'win32') {
    const { stdout } = await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-CimInstance Win32_ComputerSystemProduct).UUID',
      ],
      options,
    );
    const value = stdout.trim();
    if (!value) throw new MachineIdentityError();
    return value;
  }

  // Linux：/etc/machine-id 是 systemd 的标准位置；容器里常是空文件。
  const { stdout } = await run('cat', ['/etc/machine-id'], options);
  const value = stdout.trim();
  if (!value) throw new MachineIdentityError();
  // machine-id 是 32 位 hex（无连字符），补成 UUID 形状便于与 macOS 对齐。
  return value.length === 32
    ? `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
    : value;
};

/**
 * 计算本机指纹（带缓存）。
 *
 * 缓存是必要的：`ioreg` 要几十毫秒，而指纹在每次授权校验时都会被用到。
 */
export class MachineIdentity {
  private cached: string | null = null;
  private pending: Promise<string> | null = null;

  constructor(private readonly reader: RawIdentityReader = readRawIdentity) {}

  /** 取指纹；失败抛 `MachineIdentityError`。 */
  async get(): Promise<string> {
    if (this.cached) return this.cached;
    this.pending ??= (async () => {
      const raw = await this.reader();
      this.cached = fingerprint(raw);
      return this.cached;
    })();
    try {
      return await this.pending;
    } finally {
      this.pending = null;
    }
  }

  /** 取指纹但失败时返回 null（界面用来决定「能不能买」）。 */
  async tryGet(): Promise<string | null> {
    try {
      return await this.get();
    } catch {
      return null;
    }
  }

  /** 清缓存（测试用）。 */
  reset(): void {
    this.cached = null;
    this.pending = null;
  }
}
