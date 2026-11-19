import { PlatformCreditsSchema } from '@zznote/shared';
import { parseBillingCatalog, parseLedger, parseWallet } from './billing';
import type { UpdateInfo, UpdatePlatform } from './update';

/**
 * 平台服务端客户端（PLT-02）。
 *
 * ## 只做「调哪个接口、参数怎么校验」，不做业务判断
 *
 * 额度、授权、遥测各自有模块。这里的职责是：把请求发给平台的共享后端
 * （runjam_web 的 Supabase Edge Function `platform`），并把错误归一成
 * 用户能看懂的话。
 *
 * ## 为什么所有响应都当「不可信」处理
 *
 * 服务端返回的 `{ tier: 'pro' }` 不能直接当作「用户是 Pro」——
 * 真正的 Pro 判定由 `device-pro` 的本地验签决定。这里的响应只用来
 * 「发现了新授权需要下载」与「展示余额」。
 */

/** 请求器接口（注入便于测试）。 */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** 客户端配置。 */
export interface PlatformConfig {
  /** 平台基地址（如 `https://supabase-proxy.runjam.app/functions/v1/platform`）。 */
  baseUrl: string;
  /** 产品 id。 */
  product: string;
  /** 应用版本。 */
  appVersion: string;
  /** 请求器。 */
  fetchImpl?: Fetcher;
  /** 会话 token（登录后才有）。 */
  token?: string;
}

/** 平台错误（`code` 用于界面分支，`message` 直接展示）。 */
export class PlatformError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'PlatformError';
    this.status = options?.status;
  }

  /** HTTP 状态（网络错误时为 undefined）。 */
  readonly status?: number;
}

/** 登录结果。 */
export interface Session {
  token: string;
  email: string;
  /** token 过期时间（ISO）。 */
  expiresAt: string;
}

/** 余额（微元：整数，避免浮点误差）。 */
export interface Balance {
  /** 剩余额度（微元）。 */
  micros: number;
  /** 展示用的货币。 */
  currency: string;
}

/** 客户端。 */
export class PlatformClient {
  private readonly fetchImpl: Fetcher;

  constructor(private readonly config: PlatformConfig) {
    this.fetchImpl = config.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  /** 发验证码（邮箱 6 位码登录）。 */
  async requestCode(email: string): Promise<void> {
    requireEmail(email);
    await this.call('/auth/code', { email: email.trim().toLowerCase() });
  }

  /** 用验证码换会话。 */
  async login(email: string, code: string): Promise<Session> {
    requireEmail(email);
    // 服务端接受 6–10 位（兼容历史已发出的旧码），这里先挡明显错误。
    if (!/^\d{6,10}$/.test(code))
      throw new PlatformError('invalid_code', '请输入邮件中的数字验证码。');

    const data = await this.call<{ token?: unknown }>('/auth/verify', {
      email: email.trim().toLowerCase(),
      code,
    });
    if (typeof data.token !== 'string' || data.token === '') {
      throw new PlatformError('invalid_response', '登录响应异常，请稍后重试。');
    }
    return {
      token: data.token,
      email: email.trim().toLowerCase(),
      // 服务端不回传过期时间（会话固定 30 天，见 runjam_web 的 platform_sessions 表）。
      expiresAt: '',
    };
  }

  async credits(claim = false) {
    const raw = await this.call(
      claim ? '/credits/checkin' : '/credits',
      {},
      claim ? 'POST' : 'GET',
    );
    const result = PlatformCreditsSchema.safeParse(raw);
    if (!result.success) throw new PlatformError('invalid_response', '积分数据异常，请稍后刷新。');
    return result.data;
  }

  /** PLT-06：公共商品目录与鉴权后的钱包/明细。 */
  async billingCatalog() {
    return parseBillingCatalog(await this.call('/catalog', {}, 'GET'));
  }
  async wallet() {
    return parseWallet(await this.call('/account', {}, 'GET'));
  }
  async ledger() {
    return parseLedger(await this.call('/ledger', {}, 'GET'));
  }

  /** 查余额（`/account` 快照的 wallet 部分）。 */
  async balance(): Promise<Balance> {
    const data = await this.call<{ wallet?: { availableMicros?: unknown } }>('/account', {}, 'GET');
    const micros =
      typeof data.wallet?.availableMicros === 'number' &&
      Number.isSafeInteger(data.wallet.availableMicros)
        ? data.wallet.availableMicros
        : 0;
    return { micros, currency: 'CNY' };
  }

  /** 退出登录（吊销服务端会话）。 */
  async logout(): Promise<void> {
    await this.call('/auth/logout', {});
  }

  /**
   * 旧版激活码兑换（PLT-04）。
   *
   * 输入是**明文激活码**——哈希在主进程算（sha256('zznote:'+code)），
   * 不把「客户端会算什么哈希」暴露给renderer。返回与服务端 restore 同形：
   * 复用兑换则 `{reused: true}`（无 license），新兑换带 license。
   */
  async redeemLegacy(input: { machineId: string; code: string }): Promise<{
    reused: boolean;
    license?: { payload: string; signature: string };
  }> {
    if (!/^[a-f0-9]{64}$/.test(input.machineId)) {
      throw new PlatformError('invalid_machine', '设备标识无效。');
    }
    const code = input.code.trim();
    if (code === '' || code.length > 200) {
      throw new PlatformError('invalid_code', '请输入有效的激活码。');
    }
    // 哈希口径与 runjam_web 的 import-legacy-codes.mjs / platform_legacy_redeem 一致。
    const { createHash } = await import('node:crypto');
    const codeHash = createHash('sha256').update(`zznote:${code}`).digest('hex');
    return this.call('/legacy/redeem', { machineId: input.machineId, codeHash });
  }

  /** 下单，返回收银台地址（由 `payment-url` 校验，这里不重复）。 */
  async createOrder(sku: string): Promise<{ checkoutUrl: string; orderId: string }> {
    if (typeof sku !== 'string' || sku === '' || sku.length > 100) {
      throw new PlatformError('invalid_sku', '商品编号无效。');
    }
    const data = await this.call<{ checkoutUrl?: unknown; orderId?: unknown }>('/checkout', {
      sku,
    });
    if (typeof data.checkoutUrl !== 'string' || typeof data.orderId !== 'string') {
      throw new PlatformError('invalid_response', '下单响应异常，请稍后重试。');
    }
    return { checkoutUrl: data.checkoutUrl, orderId: data.orderId };
  }

  /** 拉取本机的设备授权（指纹由 `machine-identity` 算）。 */
  async fetchLicense(machineId: string): Promise<{ payload: string; signature: string } | null> {
    if (!/^[a-f0-9]{64}$/.test(machineId)) {
      throw new PlatformError('invalid_machine', '设备标识无效。');
    }
    const data = await this.call<{ license?: unknown }>('/pro/restore', { machineId });
    const license = data.license;
    if (typeof license !== 'object' || license === null) return null;
    const { payload, signature } = license as { payload?: unknown; signature?: unknown };
    if (typeof payload !== 'string' || typeof signature !== 'string') return null;
    return { payload, signature };
  }

  /**
   * 检查更新（REL-02）。
   *
   * GET `/updates/latest?current=<版本>`。服务端按 IP 国家返回对应镜像地址，
   * 客户端直接用 `url`。返回 null 表示「拿不到」（网络/格式问题），
   * 调用方应静默——更新检查失败不该打扰用户。
   */
  async checkUpdate(platform: UpdatePlatform): Promise<UpdateInfo | null> {
    const path = `/updates/latest?current=${encodeURIComponent(this.config.appVersion)}`;
    try {
      const data = await this.call<{
        version?: unknown;
        pub_date?: unknown;
        notes?: unknown;
        platforms?: unknown;
      }>(path, {}, 'GET');
      if (typeof data.version !== 'string') return null;
      const platforms: UpdateInfo['platforms'] = {};
      if (typeof data.platforms === 'object' && data.platforms !== null) {
        for (const [key, value] of Object.entries(data.platforms as Record<string, unknown>)) {
          if (typeof key !== 'string' || typeof value !== 'object' || value === null) continue;
          const item = value as {
            url?: unknown;
            signature?: unknown;
            url_github?: unknown;
            url_cn?: unknown;
          };
          if (typeof item.url !== 'string') continue;
          platforms[key as UpdatePlatform] = {
            url: item.url,
            ...(typeof item.signature === 'string' ? { signature: item.signature } : {}),
            ...(typeof item.url_github === 'string' ? { urlGithub: item.url_github } : {}),
            ...(typeof item.url_cn === 'string' ? { urlCn: item.url_cn } : {}),
          };
        }
      }
      void platform; // 平台筛选在 evaluateUpdate 里做（客户端只负责搬运数据）。
      return {
        version: data.version,
        pubDate: typeof data.pub_date === 'string' ? data.pub_date : '',
        notes: typeof data.notes === 'string' ? data.notes : '',
        platforms,
      };
    } catch {
      // 更新检查失败静默：网络/服务端问题都不该弹窗。
      return null;
    }
  }

  /**
   * 提交反馈（REL-04）。
   *
   * 服务端必填 `installation_id`（安装 UUID）与 `request_id`（幂等键）：
   * 后者让「提交失败后重试」不会产生重复反馈。`request_id` 由调用方在
   * **开始填写时**生成并保留，不要每次重试都换新的。
   */
  async sendFeedback(input: {
    type: 'bug' | 'feature' | 'praise' | 'other';
    content: string;
    installationId: string;
    requestId: string;
    email?: string;
  }): Promise<{ id: string }> {
    const content = input.content.trim();
    if (content === '' || content.length > 10_000) {
      throw new PlatformError('invalid_feedback', '请填写 1–10,000 字的反馈内容。');
    }
    if (input.email !== undefined && input.email !== '') requireEmail(input.email);
    if (!/^[a-f0-9-]{36}$/i.test(input.installationId)) {
      throw new PlatformError('invalid_installation', '安装标识无效。');
    }
    if (input.requestId === '') {
      throw new PlatformError('invalid_request', '缺少反馈标识。');
    }
    const data = await this.call<{ id?: unknown }>('/feedback', {
      installation_id: input.installationId,
      request_id: input.requestId,
      type: input.type,
      content,
      ...(input.email !== undefined && input.email !== '' ? { email: input.email } : {}),
    });
    return { id: typeof data.id === 'string' ? data.id : '' };
  }

  /** 底层请求（默认 POST；`/account` 快照是 GET，见 runjam_web handler 的路由）。 */
  private async call<T = Record<string, unknown>>(
    path: string,
    body: unknown,
    method: 'POST' | 'GET' = 'POST',
  ): Promise<T> {
    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/${this.config.product}${path}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        // GET 不带 body（服务端对 GET 的 body 直接忽略，带上反而不规范）。
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.token ? { Authorization: `Bearer ${this.config.token}` } : {}),
          'X-App-Version': this.config.appVersion,
        },
      });
    } catch (cause) {
      // 网络失败与业务失败要区分：前者可以说「检查网络」。
      // `cause` 保留下来便于排查是 DNS、TLS 还是代理问题。
      throw new PlatformError('network', '无法连接服务器，请检查网络后重试。', { cause });
    }

    if (!response.ok) {
      throw new PlatformError(statusCode(response.status), httpMessage(response.status), {
        status: response.status,
      });
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new PlatformError('invalid_response', '服务器响应格式异常，请稍后重试。');
    }
  }
}

/** 邮箱校验（与后端一致：不追求 RFC 完整，只挡明显错误）。 */
function requireEmail(email: string): void {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254) {
    throw new PlatformError('invalid_email', '请填写有效的邮箱地址。');
  }
}

/** HTTP 状态 → 错误码。 */
function statusCode(status: number): string {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'request_failed';
}

/** HTTP 状态 → 用户可读的话。 */
function httpMessage(status: number): string {
  if (status === 401 || status === 403) return '登录已过期，请重新登录。';
  if (status === 404) return '服务接口不存在，请更新应用。';
  if (status === 429) return '操作太频繁，请稍后再试。';
  if (status >= 500) return '服务器暂时不可用，请稍后重试。';
  return '请求失败，请稍后重试。';
}
