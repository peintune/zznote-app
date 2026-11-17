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

import { resolveEndpoint } from './endpoint';
import { HOSTED_PROVIDER_ID, HOSTED_SERVICE } from './hosted';

/** 用途分档（手册 07）。每档有独立的默认模型与参数。 */
export const PURPOSES = ['chat', 'judge', 'complete', 'organize'] as const;
export type Purpose = (typeof PURPOSES)[number];

/** 一个 provider 的配置（不含密钥）。 */
export interface ProviderConfig {
  /** 用户可读的标识。 */
  id: string;
  /** 展示名（`DeepSeek` / `本地 Ollama`）。 */
  label: string;
  /** 规范化后的完整端点。 */
  endpoint: string;
  model: string;
  /** 是否流式。 */
  stream: boolean;
  /** 总超时（秒）。 */
  timeout: number;
}

/** 加密存储的最小接口（Electron `safeStorage` 的子集，便于测试替身）。 */
export interface SafeStorageLike {
  /** 系统安全后端是否真的可用。Linux 的 `basic_text` 不算。 */
  isEncryptionAvailable(): boolean | Promise<boolean>;
  /** 后端名（可选，用于识别 `basic_text`）。 */
  getSelectedStorageBackend?(): string;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** 持久化到磁盘的形状（**含** `encryptedKey`，永不外泄）。 */
interface StoredSettings {
  revision: number;
  providers: (ProviderConfig & { encryptedKey?: string })[];
  /** 用途 → provider id 的映射。 */
  routing: Record<Purpose, string>;
}

/** 对外可见的形状（**不含**密钥）。 */
export interface PublicSettings {
  revision: number;
  providers: (ProviderConfig & { hasKey: boolean })[];
  routing: Record<Purpose, string>;
  /** 系统安全存储是否可用；不可用时界面要提示「只能本次运行保存密钥」。 */
  secure: boolean;
  /** 读取配置文件时的错误（有值时界面应提示重新保存）。 */
  error: string;
}

/** 校验并规范化一个 provider 配置。 */
export function validateProvider(input: {
  id?: unknown;
  label?: unknown;
  endpoint?: unknown;
  model?: unknown;
  stream?: unknown;
  timeout?: unknown;
}): ProviderConfig {
  const endpoint = resolveEndpoint(String(input.endpoint ?? ''));
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (model === '' || model.length > 200) {
    throw new Error('请输入 1–200 字的模型名称。');
  }
  const timeout = Number(input.timeout);
  if (!Number.isInteger(timeout) || timeout < 30 || timeout > 600) {
    throw new Error('总超时应为 30–600 秒。');
  }
  if (typeof input.stream !== 'boolean') throw new Error('响应模式无效。');

  // `hosted` 是托管路由的保留 id（AI-02）：用户建的 provider 用它会与
  // 托管路由冲突（路由表指向它时到底是用户的还是平台的？）。
  const id = typeof input.id === 'string' && input.id !== '' ? input.id.slice(0, 64) : 'default';
  if (id === 'hosted') throw new Error('该 id 为内置 AI 保留，请换一个。');
  const label =
    typeof input.label === 'string' && input.label.trim() !== ''
      ? input.label.trim().slice(0, 80)
      : id;

  return { id, label, endpoint, model, stream: input.stream, timeout };
}

/** 校验密钥格式（不发出去之前就挡下明显的垃圾）。 */
export function validateKey(key: unknown): string {
  if (typeof key !== 'string' || key.length > 4096 || hasControlChar(key)) {
    throw new Error('API 密钥格式无效。');
  }
  return key;
}

/**
 * 是否含控制字符。
 *
 * 用逐字符判断而不是 `/[\x00-\x1f\x7f]/`：后者会被 ESLint 的 `no-control-regex`
 * 拦下，而这条规则的用意正是「别在正则里写不可见字符」——这里照它的意思做。
 * 控制字符必须拒绝：它们能用于 HTTP header 注入（`\r\n`）。
 */
function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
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
          ? (raw.providers as StoredSettings['providers'])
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
        routing: this.reconcileRouting({ ...this.value.routing }, others.length === 0, next.id),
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
        if (routing[purpose] === id) routing[purpose] = providers[0]?.id ?? '';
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
    const id =
      this.value.routing[purpose] || this.value.routing.chat || this.value.providers[0]?.id;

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
    };
    return { service, key };
  }

  /** 路由表里指向已删除 provider 的项要修掉，否则取凭据时会拿到空。 */
  private reconcileRouting(
    routing: Record<Purpose, string>,
    firstProvider: boolean,
    id: string,
  ): Record<Purpose, string> {
    if (firstProvider) {
      for (const purpose of PURPOSES) routing[purpose] = id;
      return routing;
    }
    for (const purpose of PURPOSES) {
      if (routing[purpose] === '') routing[purpose] = id;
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
