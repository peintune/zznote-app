/**
 * 安装标识（REL-04）。
 *
 * ## 它是什么，不是什么
 *
 * 一个**随机 UUID**，首次启动时生成并存到 `userData/installation-id`。
 * 用途只有两个：
 * 1. 反馈归因（「这个用户报了三次同一个 bug」）；
 * 2. 遥测去重（服务端的 `platform_installations` 表按它聚合）。
 *
 * 它**不是**设备指纹：与硬件无关、重装即换、不含任何可识别信息。
 * 这一点很重要——手册 13 明确旧版把 machineId 直接上报是错误做法。
 *
 * ## 为什么不放数据库
 *
 * 它在 App ready 之前就可能被需要（反馈入口可能在启动早期打开），
 * 而数据库要等 vault 初始化。一个 36 字节的文件最省事。
 */

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** 文件名。 */
const FILE = 'installation-id';

/** UUID 格式（v4 也匹配这个宽松式样）。 */
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/**
 * 读取或创建安装标识。
 *
 * 文件损坏或内容不合法时**重新生成**——宁可让服务端看到一个新安装，
 * 也不要带着一个畸形 id 反复被拒（反馈会全部失败）。
 */
export function installationId(userDataDir: string): string {
  const file = path.join(userDataDir, FILE);
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (UUID_RE.test(existing)) return existing;
  } catch {
    // 不存在或读不了：走创建。
  }
  const created = randomUUID();
  try {
    mkdirSync(userDataDir, { recursive: true });
    writeFileSync(file, created, { mode: 0o600 });
  } catch {
    // 写不进去（只读目录）就只在本次运行有效。
  }
  return created;
}

/** 仅供测试：清空模块级缓存。 */
export function resetInstallationCache(): void {
  cached = null;
}

/** 缓存（同一进程内只读一次文件）。 */
let cached: { dir: string; id: string } | null = null;

/** 带缓存的版本（主进程用这个）。 */
export function cachedInstallationId(userDataDir: string): string {
  if (cached !== null && cached.dir === userDataDir) return cached.id;
  const id = installationId(userDataDir);
  cached = { dir: userDataDir, id };
  return id;
}
