/**
 * 更新检查与版本比较（REL-02）。
 *
 * ## 数据来源
 *
 * `GET /platform/zznote/updates/latest?current=<版本>`，返回：
 * ```json
 * { "version": "1.2.3", "pub_date": "...", "notes": "...", "platforms": {
 *     "darwin-aarch64": { "url": "...", "signature": "...", "url_github": "...", "url_cn": "..." } } }
 * ```
 * 版本为空串表示「没有发布过」（服务端的新产品默认状态）。
 *
 * ## 决策
 *
 * 1. **版本比较不能用字符串比较**。`1.10.0` 与 `1.9.0` 字符串比较会得出后者更大。
 *    按段落比数字，预发布标记（`-beta.1`）视为**小于**同版本的正式版。
 * 2. **下载地址必须是 https**。更新包是会被执行的二进制——http 等于给中间人
 *    一个替换安装包的机会。域名不白名单（GitHub 与 OSS 镜像都要用），
 *    但协议必须是 https。
 * 3. **6 小时检查一次，失败静默**。更新检查不该打扰用户：网络失败、服务端
 *    503、解析失败都只记日志，不弹窗——用户没做错任何事。
 * 4. **国内优先用镜像**：服务端已经按 IP 国家返回 `url`（CN 用 OSS 镜像），
 *    客户端直接用 `url` 即可，不用自己判断。
 */

/** 平台标识（与服务端的 platforms key 一致）。 */
export type UpdatePlatform = 'darwin-aarch64' | 'darwin-x86_64' | 'windows-x86_64' | 'linux-x86_64';

/** 一个平台的下载信息。 */
export interface UpdateTarget {
  url: string;
  /** 更新包签名（electron-updater 用；当前未接入自动更新，先存着）。 */
  signature?: string;
  /** GitHub 原地址（国内镜像不可用时的兜底信息）。 */
  urlGithub?: string;
  /** 国内镜像地址。 */
  urlCn?: string;
}

/** 服务端返回的更新信息。 */
export interface UpdateInfo {
  version: string;
  pubDate: string;
  notes: string;
  platforms: Partial<Record<UpdatePlatform, UpdateTarget>>;
}

/** 一次检查的结果。 */
export type UpdateCheck =
  | { kind: 'none' }
  | { kind: 'available'; version: string; notes: string; target: UpdateTarget | null }
  | { kind: 'error'; reason: string };

/** 检查间隔：6 小时（手册 11）。 */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 解析版本号为数字段（`1.2.3-beta.1` → {nums:[1,2,3], pre:'beta.1'}）。 */
export function parseVersion(value: string): { nums: number[]; pre: string } | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/.exec(value.trim());
  if (!match) return null;
  return {
    nums: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ?? '',
  };
}

/**
 * 比较两个版本。
 *
 * 返回正数表示 `a` 更新，负数表示 `b` 更新，0 表示相等。
 * 预发布版（有 `-` 后缀）**小于**同版本正式版。
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  // 解析不了的版本视为最旧（避免「服务端返回畸形版本导致永不更新」）。
  if (!left && !right) return 0;
  if (!left) return -1;
  if (!right) return 1;

  for (let index = 0; index < 3; index += 1) {
    const diff = (left.nums[index] ?? 0) - (right.nums[index] ?? 0);
    if (diff !== 0) return diff;
  }
  // 同版本号：正式版 > 预发布版。
  if (left.pre === '' && right.pre !== '') return 1;
  if (left.pre !== '' && right.pre === '') return -1;
  // 两个都是预发布：按段落比（`beta.2` > `beta.1`）。
  const aParts = left.pre.split('.');
  const bParts = right.pre.split('.');
  for (let index = 0; index < Math.max(aParts.length, bParts.length); index += 1) {
    const x = aParts[index];
    const y = bParts[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}

/** 当前运行平台 → 更新平台标识。 */
export function currentPlatform(
  platform: string = process.platform,
  arch: string = process.arch,
): UpdatePlatform | null {
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'darwin-aarch64' : 'darwin-x86_64';
  }
  if (platform === 'win32') return 'windows-x86_64';
  if (platform === 'linux') return 'linux-x86_64';
  return null;
}

/** 校验下载地址：必须是 https。 */
export function isSafeDownloadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * 判断服务端返回里是否有可用更新。
 *
 * `current` 是当前版本。`platform` 是本机平台标识（未知时返回 `available`
 * 但 `target: null`——界面应显示「有新版本，请到官网下载」）。
 */
export function evaluateUpdate(
  info: UpdateInfo,
  current: string,
  platform: UpdatePlatform | null,
): UpdateCheck {
  // 空版本 = 服务端还没发布过任何版本。
  if (info.version === '') return { kind: 'none' };
  if (parseVersion(info.version) === null) {
    return { kind: 'error', reason: '服务端版本号格式异常' };
  }
  if (compareVersions(info.version, current) <= 0) return { kind: 'none' };

  const raw = platform === null ? undefined : info.platforms[platform];
  // 地址不安全当没有——不能给用户一个可被替换的安装包链接。
  const target = raw && isSafeDownloadUrl(raw.url) ? raw : null;
  return {
    kind: 'available',
    version: info.version,
    notes: info.notes,
    target,
  };
}
