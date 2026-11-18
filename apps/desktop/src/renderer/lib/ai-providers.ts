/**
 * AI 服务设置页的纯逻辑（AI-14）：新建草稿、id 生成、预设。
 *
 * 从 `SettingsAi.vue` 抽出来有两个原因：组件已接近 300 行上限；更重要的是
 * **「新建服务的 id」曾经是个真 bug**——草稿 id 写死 `'default'`，点「添加服务」
 * 保存第二个服务时会覆盖第一个（连密钥一起继承）。这类错误只有断言「新建的 id
 * 不与任何已有 id 相同」才能守住，所以逻辑必须能脱离组件单测。
 */

export type ProviderKind = 'chat' | 'systemone';

/** 表单草稿（与 `ProviderDraft` 同形，多一个 `kind`）。 */
export interface ProviderDraftData {
  id: string;
  label: string;
  endpoint: string;
  model: string;
  stream: boolean;
  timeout: number;
  kind: ProviderKind;
}

/**
 * 生成一个不与已有服务重复的 id。
 *
 * 基于类型取前缀（`chat` / `jev`），已被占用就加序号。**不用随机数**：id 会出现在
 * 配置文件和路由表里，可读的 id 方便用户手改和排查，且测试结果可复现。
 */
export function newProviderId(kind: ProviderKind, existing: readonly string[]): string {
  const base = kind === 'systemone' ? 'jev' : 'chat';
  const taken = new Set(existing);
  if (!taken.has(base)) return base;
  for (let index = 2; ; index += 1) {
    const candidate = `${base}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * 新建服务的初始草稿。
 *
 * 判定服务的**地址故意留空**：JEV 的网关地址是用户自己的，软件不内置默认值
 * （也不能内置——那是内部网关）。聊天服务沿用原来的 DeepSeek 示例，
 * 它是公开服务，示范「只填基础地址」。
 */
export function newDraft(
  kind: ProviderKind,
  existingIds: readonly string[],
  labels: { judgeLabel: string; judgeModel: string },
): ProviderDraftData {
  const id = newProviderId(kind, existingIds);
  if (kind === 'systemone') {
    return {
      id,
      label: labels.judgeLabel,
      endpoint: '',
      model: labels.judgeModel,
      stream: false,
      timeout: 60,
      kind,
    };
  }
  return {
    id,
    label: 'DeepSeek',
    endpoint: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    stream: true,
    timeout: 120,
    kind,
  };
}

/** 表单里「新建」的两个入口：`'new'` 对话模型，`'new-judge'` 判定模型。 */
export type EditingState = null | 'new' | 'new-judge' | string;

/** 编辑状态是不是新建。 */
export function isCreating(editing: EditingState): editing is 'new' | 'new-judge' {
  return editing === 'new' || editing === 'new-judge';
}

/**
 * 路由下拉里某个用途能选哪些服务。
 *
 * 判定服务只能出现在「证据判定」里——与主进程 `setRouting` 的拒绝规则一致，
 * 界面上直接不给选，比让用户选了再看到报错更好。
 */
export function routableProviders<T extends { kind: ProviderKind }>(
  providers: readonly T[],
  purpose: 'judge' | 'complete' | 'organize',
): T[] {
  return providers.filter((provider) => provider.kind === 'chat' || purpose === 'judge');
}
