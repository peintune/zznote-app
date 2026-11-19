/**
 * AI 服务配置与密钥存储（AI-01，从 pasteguana `lib/ai-settings.js` 移植并扩展）。
 *
 * ## 相对旧实现的两处扩展
 *
 * 1. **多 provider、多用途分档**（手册 07）：旧版只有一个 `default` 服务。
 *    新版每个用途（`chat` / `judge` / `complete` / `organize`）可以指向不同的
 *    provider + 模型——「判定用便宜模型、对话用强模型」是省钱的关键。
 * 2. **`safeStorage` 依赖注入**：旧版直接从 Electron 取，导致这份逻辑没法单测。
 *    现在只要求传入一个满足 `SafeStorageLike` 的对象，测试可以传内存实现。
 *
 * ## 密钥处理的三条规矩（沿用旧实现，每一条都有原因）
 *
 * - 密钥**只存在 `safeStorage` 加密后的字段里**，配置文件里永远没有明文。
 * - `safeStorage` 不可用时（Linux 的 `basic_text` 后端等于明文）**拒绝保存**，
 *   必须让用户勾「仅本次运行」，而不是悄悄降级。
 * - 对外返回的对象**永远不含** `encryptedKey`，只给 `hasKey` 布尔。
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { HOSTED_PROVIDER_ID, HOSTED_SERVICE } from './hosted';
import {
  PURPOSES,
  canServe,
  validateKey,
  validateProvider,
  withKind,
  type ProviderConfig,
  type PublicSettings,
  type Purpose,
  type SafeStorageLike,
} from './provider-config';

// 外部一直从 './settings' 导入这些名字；拆文件不该让调用方跟着改。
export {
  PROVIDER_KINDS,
  PURPOSES,
  canServe,
  validateKey,
  validateProvider,
} from './provider-config';
export type {
  ProviderConfig,
  ProviderKind,
  PublicSettings,
  Purpose,
  SafeStorageLike,
} from './provider-config';

/** 持久化到磁盘的形状（**含** `encryptedKey`，永不外泄）。 */
interface StoredSettings {
  revision: number;
  providers: (ProviderConfig & { encryptedKey?: string })[];
  /** 用途 → provider id 的映射。 */
  routing: Record<Purpose, string>;
}

/**
 * 配置仓库。
 *
 * 所有写操作**串行执行**（`serial` 链）：设置页可能连续快速保存，
 * 并发写同一个 tmp 文件会互相踩。
 */
export class AiSettings {
  private readonly file: string;
  private value: StoredSettings;
  private sessionKeys = new Map<string, string>();
  private error = '';
  private serial: Promise<unknown> = Promise.resolve();

  constructor(
    directory: string,
    private readonly safeStorage: SafeStorageLike,
  ) {
    this.file = path.join(directory, 'ai-settings.json');
    this.value = {
      revision: 0,
      providers: [],
      routing: { chat: '', judge: '', complete: '', organize: '' },
    };
  }

  async init(): Promise<PublicSettings> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Partial<StoredSettings>;
      this.value = {
        revision: typeof raw.revision === 'number' ? raw.revision : 1,
        providers: Array.isArray(raw.providers)
          ? (raw.providers as StoredSettings['providers']).map(withKind)
          : [],
        routing: {
          chat: raw.routing?.chat ?? '',
          judge: raw.routing?.judge ?? '',
          complete: raw.routing?.complete ?? '',
          organize: raw.routing?.organize ?? '',
        },
      };
    } catch (error) {
      // 文件不存在是正常首次运行；其他错误要告诉用户「配置读不出来了」。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.error = 'AI 服务配置无法读取，请重新保存。';
      }
    }
    return this.public();
  }

  public(): PublicSettings {
    return {
      revision: this.value.revision,
      providers: this.value.providers.map((provider) => {
        const { encryptedKey, ...rest } = provider;
        return { ...rest, hasKey: Boolean(encryptedKey || this.sessionKeys.get(provider.id)) };
      }),
      routing: { ...this.value.routing },
      secure: this.isSecure(),
      error: this.error,
    };
  }

  /**
   * 安全存储是否可用。
   *
   * `basic_text` 必须当作**不可用**：那是 Linux 上的明文兜底后端，
   * 用它加密等于把密钥以 base64 存盘。
   */
  private isSecure(): boolean {
    if (this.safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
    const available = this.safeStorage.isEncryptionAvailable();
    // 同步接口（Electron 的 `isEncryptionAvailable` 是同步的）。
    return typeof available === 'boolean' ? available : true;
  }

  /** 保存一个 provider；`key` 为空表示「不改动现有密钥」。 */
  async saveProvider(input: {
    provider: Parameters<typeof validateProvider>[0];
    key?: string;
    /** 密钥只保存在内存里（系统安全存储不可用时唯一选项）。 */
    sessionOnly?: boolean;
    /** 显式清除已保存的密钥。 */
    clearKey?: boolean;
    /** 乐观锁：与当前 revision 不一致说明别处改过了。 */
    revision?: number;
  }): Promise<PublicSettings> {
    return this.enqueue(async () => {
      if (input.revision !== undefined && input.revision !== this.value.revision) {
        throw new Error('AI 配置已更新，草稿已保留，请重新打开设置。');
      }

      const next = validateProvider(input.provider);
      const others = this.value.providers.filter((provider) => provider.id !== next.id);
      const existing = this.value.providers.find((provider) => provider.id === next.id);
      // 编辑已有服务不能改它的协议：路由表按旧协议放行过它，悄悄换掉会让
      // 「回答用的服务」变成只会打分的服务。要换协议就删了重建。
      if (existing && existing.kind !== next.kind) {
        throw new Error('不能修改已有服务的类型，请删除后重新添加。');
      }

      let sessionKey = this.sessionKeys.get(next.id) ?? '';
      let encryptedKey = input.clearKey ? undefined : existing?.encryptedKey;

      if (input.clearKey) {
        sessionKey = '';
      } else if (input.key) {
        const key = validateKey(input.key);
        if (input.sessionOnly) {
          sessionKey = key;
          encryptedKey = undefined;
        } else {
          if (!this.isSecure()) {
            throw new Error('系统安全存储不可用，请勾选「仅本次运行保存密钥」。');
          }
          encryptedKey = this.safeStorage.encryptString(key).toString('base64');
          sessionKey = '';
        }
      }

      const stored: ProviderConfig & { encryptedKey?: string } = {
        ...next,
        ...(encryptedKey ? { encryptedKey } : {}),
      };

      this.value = {
        revision: this.value.revision + 1,
        providers: [...others, stored],
        // 新 provider 若是第一个，顺手把它设成所有用途的默认。
        routing: this.reconcileRouting({ ...this.value.routing }, others, next),
      };

      await this.persist();
      if (sessionKey) this.sessionKeys.set(next.id, sessionKey);
      else this.sessionKeys.delete(next.id);
      this.error = '';
      return this.public();
    });
  }

  /** 设置某个用途用哪个 provider。 */
  async setRouting(routing: Partial<Record<Purpose, string>>): Promise<PublicSettings> {
    return this.enqueue(async () => {
      const next = { ...this.value.routing };
      for (const purpose of PURPOSES) {
        const id = routing[purpose];
        if (id === undefined) continue;
        // `hosted` 是内置 AI 的保留 id（不在 providers 表里），指向它合法。
        if (
          id !== '' &&
          id !== HOSTED_PROVIDER_ID &&
          !this.value.providers.some((provider) => provider.id === id)
        ) {
          throw new Error(`用途 ${purpose} 指向了不存在的服务。`);
        }
        const target = this.value.providers.find((provider) => provider.id === id);
        if (target?.kind === 'systemone' && purpose !== 'judge') {
          throw new Error('判定服务只能用于「证据判定」，不能生成回答、补全或整理。');
        }
        next[purpose] = id;
      }
      this.value = { ...this.value, revision: this.value.revision + 1, routing: next };
      await this.persist();
      return this.public();
    });
  }

  /** 删除一个 provider（同时清掉指向它的路由）。 */
  async removeProvider(id: string): Promise<PublicSettings> {
    return this.enqueue(async () => {
      const providers = this.value.providers.filter((provider) => provider.id !== id);
      const routing = { ...this.value.routing };
      for (const purpose of PURPOSES) {
        if (routing[purpose] === id) {
          routing[purpose] = providers.find((item) => canServe(item, purpose))?.id ?? '';
        }
      }
      this.value = { revision: this.value.revision + 1, providers, routing };
      this.sessionKeys.delete(id);
      await this.persist();
      return this.public();
    });
  }

  /**
   * 取出某个用途要用的服务与密钥。
   *
   * 用途没配就退回 `chat`，再没有就退回第一个 provider——
   * 「只配了一个服务」是最常见的用法，不该因为没配 judge 就报错。
   */
  async credentials(
    purpose: Purpose = 'chat',
    hostedToken?: string,
  ): Promise<{ service: ProviderConfig; key: string }> {
    return this.credentialsFor(
      this.resolveId(purpose) ?? (hostedToken ? HOSTED_PROVIDER_ID : undefined),
      hostedToken,
    );
  }

  /**
   * 按 id 取服务与密钥。`credentials(purpose)` 是它加一步「用途 → id」。
   *
   * 单独公开给连接测试用：测试要对准**某一个**已保存的服务，不能被路由表带到别处。
   */
  async credentialsFor(
    id: string | undefined,
    hostedToken?: string,
  ): Promise<{ service: ProviderConfig; key: string }> {
    // 托管路由（AI-02）：provider 表里没有它，service 是固定的，鉴权用会话 token。
    // token 每次由调用方传（account-service 管），**不落盘**——存了会在登出后仍被使用。
    if (id === HOSTED_PROVIDER_ID) {
      if (!hostedToken) throw new Error('内置 AI 需要先登录账号。');
      return {
        service: {
          id: HOSTED_PROVIDER_ID,
          label: '内置 AI',
          endpoint: HOSTED_SERVICE.endpoint,
          model: HOSTED_SERVICE.model,
          stream: HOSTED_SERVICE.stream,
          timeout: HOSTED_SERVICE.timeout,
          kind: 'chat',
        },
        key: hostedToken,
      };
    }

    const provider = this.value.providers.find((item) => item.id === id);
    if (!provider) throw new Error('请先在设置 → AI 中配置服务。');

    let key = this.sessionKeys.get(provider.id) ?? '';
    if (!key && provider.encryptedKey) {
      if (!this.isSecure()) {
        throw new Error('安全存储暂不可用，请重新设置本次运行的密钥。');
      }
      try {
        key = this.safeStorage.decryptString(Buffer.from(provider.encryptedKey, 'base64'));
      } catch {
        throw new Error('密钥暂时无法解密，请到 AI 设置重新填写。');
      }
    }

    // 本机推理服务（Ollama / LM Studio）本来就不需要 Key。
    const isLoopback = new URL(provider.endpoint).protocol === 'http:';
    if (!key && !isLoopback) throw new Error('请在 AI 设置中填写 API 密钥。');

    // 显式构造而不是解构丢弃：返回值会一路传到调用方（可能被日志打印），
    // 所以绝不能把 `encryptedKey` 带出去。
    const service: ProviderConfig = {
      id: provider.id,
      label: provider.label,
      endpoint: provider.endpoint,
      model: provider.model,
      stream: provider.stream,
      timeout: provider.timeout,
      kind: provider.kind,
    };
    return { service, key };
  }

  /**
   * 一个用途最终用哪个服务的 id。
   *
   * 顺序：该用途的路由 → `chat` 的路由 → 第一个**能承担该用途**的服务。
   * 判定服务（`systemone`）只会出现在 `judge` 的结果里：回退链上
   * 它不能顶替回答，否则「回答」会被发去一个只会打分的接口。
   */
  private resolveId(purpose: Purpose): string | undefined {
    for (const candidate of [this.value.routing[purpose], this.value.routing.chat]) {
      if (!candidate) continue;
      // 内置托管不在 providers 表里，是生成用途的合法目标。
      if (candidate === HOSTED_PROVIDER_ID) return candidate;
      const provider = this.value.providers.find((item) => item.id === candidate);
      if (provider && canServe(provider, purpose)) return provider.id;
    }
    return this.value.providers.find((item) => canServe(item, purpose))?.id;
  }

  /**
   * 保存服务后修路由表。
   *
   * - 第一个**生成类**服务：设成所有生成用途的默认，`judge` 也跟随它
   *   （「只配一个服务」是最常见的用法）；
   * - `systemone` 服务：绝不占生成用途；只在 `judge` **没有指向 systemone** 时
   *   才把 `judge` 指向它——它是为判定而生的，但不覆盖用户已选的另一个判定服务。
   */
  private reconcileRouting(
    routing: Record<Purpose, string>,
    others: ProviderConfig[],
    saved: ProviderConfig,
  ): Record<Purpose, string> {
    if (saved.kind === 'systemone') {
      const current = others.find((item) => item.id === routing.judge);
      if (current?.kind !== 'systemone') routing.judge = saved.id;
      return routing;
    }
    const hadChat = others.some((item) => item.kind === 'chat');
    for (const purpose of PURPOSES) {
      if (routing[purpose] === '') routing[purpose] = saved.id;
    }
    if (!hadChat) {
      // 第一个生成类服务：生成用途全部指向它；judge 若已指向判定服务则保留。
      for (const purpose of PURPOSES) {
        const holder = others.find((item) => item.id === routing[purpose]);
        if (purpose === 'judge' && holder?.kind === 'systemone') continue;
        routing[purpose] = saved.id;
      }
    }
    return routing;
  }

  /** 原子写：先写 tmp 再 rename，权限 0600（配置文件含密钥密文）。 */
  private async persist(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.value), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.serial.then(operation);
    // 失败不能卡住后续操作：链上只留 resolve。
    this.serial = result.catch(() => undefined);
    return result;
  }
}
