/**
 * 账号与 Pro 授权的状态服务（PLT-03）。
 *
 * 把 PLT-02 的零件串成一个状态机：
 *
 * ```
 * 启动 → 读本机指纹 → 读磁盘授权 → 验签 → tier=pro/free
 *                                   ↓ 失败
 *                              尝试联网拉取新授权（有会话时）
 * ```
 *
 * ## 三条必须做对的地方
 *
 * 1. **离线优先**：先验本地授权，不联网就能确定 tier。买断制的核心承诺是
 *    「买了永久能用」，启动时不该等网络。
 * 2. **会话 token 必须加密存**：它是账号凭证，明文落盘等于泄露账号。
 *    用注入的 `safeStorage`（不可用时降级为「仅本次运行」）。
 * 3. **授权失效要能说清原因**：`LicenseProblem` → 用户能懂的话。
 *    「这份授权属于另一台设备」与「签名坏了」的处置完全不同。
 */

import {
  checkLicense,
  isPaymentUrl,
  type Balance,
  type License,
  type LicenseContext,
  type LicenseProblem,
  type PlatformError,
  type MachineIdentity,
  type PlatformClient,
  type Session,
  type Tier,
} from '@zznote/platform';

/** 授权状态的公开视图（renderer 只能看到这些）。 */
export interface ProStatus {
  /** 当前是否 Pro。 */
  pro: boolean;
  /** 是否能购买/恢复（拿不到机器指纹时为 false）。 */
  available: boolean;
  /** 机器指纹读取失败的原因（能读到时为空）。 */
  error: string;
  /** 是否已登录（只看有没有会话，不看会话是否过期）。 */
  signedIn: boolean;
  /** 已登录的邮箱（未登录为空）。 */
  email: string;
  /** 授权失效的具体原因（无授权时为 null）。 */
  problem: LicenseProblem | null;
}

/** 服务的依赖（全部注入，便于测试）。 */
export interface AccountDeps {
  /** 机器指纹。 */
  identity: MachineIdentity;
  /** 平台客户端工厂（会话变化时重建）。 */
  createClient: (token?: string) => PlatformClient;
  /** 读授权（返回 null 表示没有）。 */
  loadLicense: () => License | null;
  /** 存授权（`null` 表示清除）。 */
  saveLicense: (license: License | null) => void;
  /** 读会话（null 表示未登录）。 */
  loadSession: () => Session | null;
  /** 存会话（`null` 表示登出）。 */
  saveSession: (session: Session | null) => void;
  /** 验签上下文（除 machineId 外的部分）。 */
  licenseContext: Omit<LicenseContext, 'machineId'>;
  /** 当前时间（测试用）。 */
  now?: () => number;
}

/**
 * 账号与授权服务。
 *
 * 所有写操作串行（`serial`）：登录、购买、恢复可能并发触发，
 * 「两个请求同时写授权文件」会互相覆盖。
 */
export class AccountService {
  private status: ProStatus = {
    pro: false,
    available: false,
    error: '',
    signedIn: false,
    email: '',
    problem: null,
  };
  private session: Session | null = null;
  private license: License | null = null;
  private serial: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: AccountDeps) {}

  /** 初始化：读指纹、读会话、验本地授权。**不联网**。 */
  async init(): Promise<ProStatus> {
    return this.enqueue(async () => {
      this.session = this.deps.loadSession();
      this.license = this.deps.loadLicense();

      const machineId = await this.deps.identity.tryGet();
      this.status = {
        pro: false,
        available: machineId !== null,
        error:
          machineId === null
            ? '无法读取本机设备标识，暂不能购买或恢复 Pro。免费功能仍可使用。'
            : '',
        signedIn: this.session !== null,
        email: this.session?.email ?? '',
        problem: null,
      };

      if (machineId === null) {
        // 拿不到指纹就无法验签（授权绑机器），只能当免费版。
        return this.status;
      }

      this.status = { ...this.status, ...this.verify(machineId) };
      return this.status;
    });
  }

  /** 当前状态（同步返回，界面可随时读）。 */
  current(): ProStatus {
    return this.status;
  }

  /** 仅供主进程托管 AI 使用；不进入任何公开状态或 IPC。 */
  hostedToken(): string | undefined {
    return this.session?.token;
  }

  /** 当前套餐（`entitlements` 的输入）。 */
  tier(): Tier {
    return this.status.pro ? 'pro' : 'free';
  }

  /** 发验证码。 */
  async requestCode(email: string): Promise<void> {
    await this.deps.createClient().requestCode(email);
  }

  /** 登录：拿会话、落盘、尝试拉授权。 */
  async login(email: string, code: string): Promise<ProStatus> {
    return this.enqueue(async () => {
      const session = await this.deps.createClient().login(email, code);
      this.session = session;
      this.deps.saveSession(session);
      this.status = { ...this.status, signedIn: true, email: session.email };

      // 登录后立刻尝试同步授权：老用户换机后靠这一步恢复 Pro。
      await this.refreshLocked();
      return this.status;
    });
  }

  /** 登出：清会话与授权。 */
  async logout(): Promise<ProStatus> {
    return this.enqueue(async () => {
      // 先吊销服务端会话再清本地。吊销失败（断网）也继续——
      // 服务端会话 30 天后自然过期，卡住登出更糟。
      if (this.session !== null) {
        await this.deps
          .createClient(this.session.token)
          .logout()
          .catch(() => undefined);
      }
      this.session = null;
      this.license = null;
      this.deps.saveSession(null);
      this.deps.saveLicense(null);
      this.status = {
        ...this.status,
        pro: false,
        signedIn: false,
        email: '',
        problem: null,
      };
      return this.status;
    });
  }

  /**
   * 联网刷新授权（手动「恢复购买」或定时任务用）。
   *
   * 失败**不清除本地授权**：离线时用户仍是 Pro。
   * 这是买断制与订阅制的关键差别——网络问题不该让用户失去已购功能。
   */
  async refresh(): Promise<ProStatus> {
    return this.enqueue(() => this.refreshLocked());
  }

  async credits(claim = false) {
    return this.enqueue(async () => {
      if (!this.session) throw new Error('请先邮箱登录或注册。');
      return this.deps.createClient(this.session.token).credits(claim);
    });
  }

  /** 钱包操作与登录/登出串行，响应不会跨账号提交。 */
  async catalog() {
    return this.deps.createClient().billingCatalog();
  }
  async wallet() {
    return this.enqueue(async () => {
      if (!this.session) throw new Error('请先登录 AI 账号。');
      return this.deps.createClient(this.session.token).wallet();
    });
  }
  async ledger() {
    return this.enqueue(async () => {
      if (!this.session) throw new Error('请先登录 AI 账号。');
      return this.deps.createClient(this.session.token).ledger();
    });
  }

  /** 查余额。 */
  async balance(): Promise<Balance> {
    const client = this.deps.createClient(this.session?.token);
    return client.balance();
  }

  /**
   * 下单并返回收银台地址。
   *
   * 返回前**必须校验地址**：服务端被攻破或中间人篡改时，
   * 返回的 URL 可能是钓鱼页。
   */
  async createOrder(sku: string): Promise<{ checkoutUrl: string; orderId: string }> {
    return this.enqueue(async () => {
      if (this.session === null) throw new Error('请先登录后再购买。');
      const client = this.deps.createClient(this.session.token);
      if (sku === 'ai10') {
        const catalog = await client.billingCatalog();
        if (!catalog.available || !catalog.offers.some((offer) => offer.sku === sku)) {
          throw new Error('AI 充值暂未开放，请稍后再试。');
        }
      }
      const order = await client.createOrder(sku);
      if (!isPaymentUrl(order.checkoutUrl)) {
        throw new Error('支付地址未通过验证，请稍后重试或联系客服。');
      }
      return order;
    });
  }

  /**
   * 旧版激活码兑换（PLT-04）。
   *
   * 无需登录（机器绑定）：直接拿指纹调平台。成功后落盘并更新状态。
   */
  async redeemLegacy(code: string): Promise<{ reused: boolean; pro: boolean; error: string }> {
    return this.enqueue(async () => {
      const machineId = await this.deps.identity.tryGet();
      if (machineId === null) {
        return { reused: false, pro: false, error: '无法读取本机设备标识。' };
      }
      try {
        const result = await this.deps.createClient().redeemLegacy({ machineId, code });
        if (result.reused) {
          // 之前已兑换过：本地应该已有授权，只重新验证一次。
          this.status = { ...this.status, ...this.verify(machineId) };
          return { reused: true, pro: this.status.pro, error: '' };
        }
        if (result.license) {
          this.license = result.license;
          this.deps.saveLicense(result.license);
          this.status = { ...this.status, ...this.verify(machineId) };
          return { reused: false, pro: this.status.pro, error: '' };
        }
        return { reused: false, pro: false, error: '兑换响应异常，请稍后重试。' };
      } catch (error) {
        return {
          reused: false,
          pro: false,
          error: error instanceof Error ? error.message : '兑换失败，请稍后重试。',
        };
      }
    });
  }

  /** 内部：拉授权并验签（调用方需已持有锁）。 */
  private async refreshLocked(): Promise<ProStatus> {
    const machineId = await this.deps.identity.tryGet();
    if (machineId === null) {
      this.status = {
        ...this.status,
        available: false,
        error: '无法读取本机设备标识，暂不能恢复 Pro。',
      };
      return this.status;
    }

    if (this.session === null) {
      // 未登录时只验本地授权（离线可用）。
      this.status = { ...this.status, ...this.verify(machineId) };
      return this.status;
    }

    try {
      const fetched = await this.deps.createClient(this.session.token).fetchLicense(machineId);

      if (fetched !== null) {
        this.license = fetched;
        this.deps.saveLicense(fetched);
      }
      // 服务端说没有授权时**不清除本地**：可能是退款处理中或接口异常，
      // 静默降级会让用户以为「买了没了」。清除授权应有明确信号（未来加 `revoked` 字段）。
      this.status = { ...this.status, ...this.verify(machineId) };
      return this.status;
    } catch (error) {
      // 网络失败：保留本地授权，只提示「暂时无法检查」。
      const message = (error as PlatformError).message ?? '暂时无法检查授权状态。';
      this.status = {
        ...this.status,
        ...this.verify(machineId),
        error: message,
      };
      return this.status;
    }
  }

  /** 验签本地授权，返回状态补丁。 */
  private verify(machineId: string): Pick<ProStatus, 'pro' | 'problem' | 'error'> {
    if (this.license === null) {
      return { pro: false, problem: null, error: this.status.error };
    }

    const result = checkLicense(this.license, { ...this.deps.licenseContext, machineId });
    if (result.ok) return { pro: true, problem: null, error: '' };

    return {
      pro: false,
      problem: result.problem,
      error: '',
    };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.serial.then(operation);
    this.serial = result.catch(() => undefined);
    return result;
  }
}
