/**
 * 更新检查服务（REL-02）。
 *
 * ## 节奏
 *
 * 启动后延迟 30 秒检查一次（不抢启动资源），之后每 6 小时一次（手册 11）。
 * 手动检查（设置页按钮）不受这个节奏限制，但**限流 1 分钟**——
 * 连点按钮不该把平台接口打一遍。
 *
 * ## 失败静默
 *
 * 网络失败 / 服务端 503 / 响应格式坏都只在状态里记 `error`，不弹窗。
 * 更新检查是「锦上添花」，用户没做错任何事，不该被打扰。
 */

import { app } from 'electron';

import {
  CHECK_INTERVAL_MS,
  PlatformClient,
  currentPlatform,
  evaluateUpdate,
  type UpdateCheck,
} from '@zznote/platform';

/** 平台基地址（与账号服务一致）。 */
const PLATFORM_BASE = 'https://supabase-proxy.runjam.app/functions/v1/platform';

/** 启动后首次检查的延迟。 */
const FIRST_DELAY_MS = 30_000;

/** 手动检查的最小间隔。 */
const MANUAL_COOLDOWN_MS = 60_000;

/** 对外的更新状态。 */
export interface UpdateStatus {
  available: boolean;
  version: string;
  notes: string;
  url: string;
  checkedAt: number;
  error: string;
}

/** 更新服务。 */
export class UpdateService {
  private status: UpdateStatus = {
    available: false,
    version: '',
    notes: '',
    url: '',
    checkedAt: 0,
    error: '',
  };

  private timer: NodeJS.Timeout | null = null;
  private lastManualAt = 0;

  /** 当前状态。 */
  current(): UpdateStatus {
    return { ...this.status };
  }

  /** 启动周期性检查。 */
  start(): void {
    if (this.timer !== null) return;
    // 首次延迟：启动时不与索引、遥测抢带宽。
    const first = setTimeout(() => {
      void this.check();
      this.timer = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
    }, FIRST_DELAY_MS);
    // `unref` 让定时器不阻止进程退出（测试与快速退出都受益）。
    first.unref?.();
    this.timer = first;
  }

  /** 停止（退出前调用）。 */
  stop(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * 检查一次。
   *
   * @param manual 手动触发（有 1 分钟冷却，且**绕过冷却时会立即返回上次结果**）
   */
  async check(manual = false): Promise<UpdateStatus> {
    if (manual) {
      const now = Date.now();
      if (now - this.lastManualAt < MANUAL_COOLDOWN_MS && this.status.checkedAt > 0) {
        return this.current();
      }
      this.lastManualAt = now;
    }

    const platform = currentPlatform();
    if (platform === null) {
      this.status = {
        ...this.status,
        checkedAt: Date.now(),
        error: '当前平台不支持更新检查',
      };
      return this.current();
    }

    try {
      // 更新检查不需要登录态（服务端是公开接口）。
      const client = new PlatformClient({
        baseUrl: PLATFORM_BASE,
        product: 'zznote',
        appVersion: app.getVersion(),
      });
      const info = await client.checkUpdate(platform);
      if (info === null) {
        // 拿不到（网络/格式问题）：保留上次结果，只更新时间与错误说明。
        this.status = { ...this.status, checkedAt: Date.now(), error: '暂时无法检查更新' };
        return this.current();
      }

      const result: UpdateCheck = evaluateUpdate(info, app.getVersion(), platform);
      this.status = {
        available: result.kind === 'available',
        version: result.kind === 'available' ? result.version : '',
        notes: result.kind === 'available' ? result.notes : '',
        url: result.kind === 'available' ? (result.target?.url ?? '') : '',
        checkedAt: Date.now(),
        error: result.kind === 'error' ? result.reason : '',
      };
      return this.current();
    } catch (error) {
      // `checkUpdate` 内部已吞掉网络错误，这里兜的是构造/调用层的意外。
      this.status = {
        ...this.status,
        checkedAt: Date.now(),
        error: error instanceof Error ? error.message.slice(0, 200) : '检查更新失败',
      };
      return this.current();
    }
  }
}

/** 单例（启动时安装）。 */
let instance: UpdateService | null = null;

/** 安装并启动。 */
export function startUpdateService(): UpdateService {
  if (instance === null) instance = new UpdateService();
  instance.start();
  return instance;
}

/** 取当前实例。 */
export function updateService(): UpdateService | null {
  return instance;
}
