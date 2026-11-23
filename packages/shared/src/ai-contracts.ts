/**
 * AI 相关的 IPC 契约（AI-08/09/10/11）。
 *
 * 从 `ipc.ts` 抽出来：主契约表已经顶到 400 行上限，而 AI 这一组
 * （问笔记、状态、配置）是完整的一块，独立后主表只剩 `app.*` 与检索通道。
 */

import { z } from 'zod';

import {
  AgentActionKeySchema,
  AgentActionSchema,
  AgentBatchReceiptSchema,
  AgentDataProviderSchema,
  AgentDocumentSchema,
  AgentFormatSchema,
  AgentPathSchema,
  AgentPlanSchema,
  AgentWebSourceSchema,
  LegacyAgentActionSchema,
} from './agent-contracts';

const AgentWebStatusSchema = z
  .object({ configured: z.boolean(), managed: z.boolean(), secure: z.boolean() })
  .strict();

/** 服务协议（AI-14）：`chat` 是 OpenAI 兼容聊天接口，`systemone` 是 JEV 判定接口。 */
export const ProviderKindSchema = z.enum(['chat', 'systemone']);

/** 一次提问里各阶段的耗时（毫秒）。没发生的阶段为 null。 */
export const AskTimingsSchema = z
  .object({
    /** 整次提问。 */
    totalMs: z.number().int().nonnegative(),
    /**
     * **本地**检索耗时：BM25、扩展词、读索引，**不含**等判定模型的时间。
     * 单独列出来是为了让「慢在哪」可见：用户说「检索慢」时，慢的几乎都是模型。
     */
    retrieveMs: z.number().int().nonnegative(),
    /** 判定模型调用的次数与总耗时；`search` 档没有判定。 */
    judgeCalls: z.number().int().nonnegative(),
    judgeMs: z.number().int().nonnegative(),
    /** 生成回答；`search` 档没有生成，为 null。 */
    generateMs: z.number().int().nonnegative().nullable(),
    /** 首字到达用时（流式时有意义）；拿不到为 null。 */
    firstTokenMs: z.number().int().nonnegative().nullable(),
  })
  .strict();

/**
 * 问笔记的范围（AI-12）。三个维度可以组合，缺省的维度不限制。
 *
 * 路径只用来**过滤索引里已有的路径**，不会拿去读文件，所以没有目录穿越的风险；
 * 仍然在契约层挡掉 `..`、绝对路径与反斜杠：这类输入不可能匹配到任何东西，
 * 放进来只会让「为什么没结果」变得难查。
 */
const ScopePath = z
  .string()
  .max(4096)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !/^[A-Za-z]:/.test(value) &&
      !value.includes('\u0000') &&
      !value.includes('\\') &&
      !value.split('/').some((segment) => segment === '..'),
    '范围路径必须是笔记库内的相对路径',
  );

export const AskScopeSchema = z
  .object({
    /** 只问这一篇（当前笔记）。 */
    file: ScopePath.min(1).optional(),
    /** 只问这个文件夹下的笔记。空串或缺省表示整个库。 */
    folder: ScopePath.optional(),
    /**
     * 是否包含代码与网页等非文档文件。**默认 false**：笔记问答只在文档类里找，
     * 否则含代码的库里命中的是变量名而不是笔记。
     */
    includeCode: z.boolean().optional(),
  })
  .strict();

export type AskScope = z.infer<typeof AskScopeSchema>;

/** AI 通道。 */
export const AI_CONTRACTS = {
  /*
    问笔记（AI-08）。
    两档模式：没配 AI 时 `mode` 为 `search`（只有命中的段落），
    配了才是 `answer`（带 `[n]` 引用的回答）。界面必须区分，不能把检索
    结果说成「AI 回答」。
  */
  'ai.ask': {
    channel: 'ai.ask',
    input: z
      .object({
        question: z.string().trim().min(1).max(2000),
        /** 强制只检索、不生成（用户手动切换）。 */
        forceSearch: z.boolean().optional(),
        agent: z.boolean().optional(),
        /** 继续该会话已保存的 Agent 任务。实际问题与范围从主进程读取。 */
        resumeAgent: z.boolean().optional(),
        /** 显式使用当前模型重跑原任务，丢弃旧模型的检查点。 */
        restartAgent: z.boolean().optional(),
        /**
         * 本次提问的编号，由界面生成（AI-11）。
         * 流式事件与「取消」都靠它认人：界面可能连点两次提问，
         * 旧请求的增量不能写进新请求的回答里。
         */
        requestId: z.string().min(1).max(64).optional(),
        /** 问答范围（AI-12）。缺省 = 整个库、只看文档类。 */
        scope: AskScopeSchema.optional(),
        /** 主进程生成的会话 id；不接受 renderer 提供历史。 */
        conversationId: z.uuid().optional(),
      })
      .strict(),
    output: z
      .object({
        mode: z.enum(['search', 'answer', 'agent']),
        actions: z.array(AgentActionSchema).max(4).optional(),
        webSources: z.array(AgentWebSourceSchema).max(10).optional(),
        answer: z.string(),
        sources: z.array(
          z
            .object({
              index: z.number().int().positive(),
              path: z.string(),
              title: z.string(),
              line: z.number().int().nonnegative(),
              /** 命中片段（供 hover 预览与「只看检索」档展示）。 */
              snippet: z.string(),
            })
            .strict(),
        ),
        trace: z
          .object({
            degraded: z.boolean(),
            hops: z.array(
              z
                .object({
                  hop: z.number().int().nonnegative(),
                  terms: z.array(z.string()),
                  candidates: z.number().int().nonnegative(),
                  added: z.number().int().nonnegative(),
                })
                .strict(),
            ),
          })
          .strict(),
        degraded: z.boolean(),
        /** 各阶段耗时（AI-11）：让「慢在哪」可见。 */
        timings: AskTimingsSchema,
        conversationId: z.uuid().nullable(),
        messageId: z.number().int().positive().nullable(),
        rewritten: z.string().nullable(),
      })
      .strict(),
  },
  /*
    取消一次进行中的提问（AI-11）。找不到（已结束）不算错：返回 `found: false`。
  */
  'ai.cancelAsk': {
    channel: 'ai.cancelAsk',
    input: z.object({ requestId: z.string().min(1).max(64) }).strict(),
    output: z.object({ found: z.boolean() }).strict(),
  },
  'ai.applyAgentAction': {
    channel: 'ai.applyAgentAction',
    input: AgentActionKeySchema,
    output: LegacyAgentActionSchema,
  },
  'ai.applyAgentBatch': {
    channel: 'ai.applyAgentBatch',
    input: AgentActionKeySchema.extend({
      dirtyPaths: z.array(AgentPathSchema.min(1)).max(500),
      retry: z.boolean().optional(),
    }),
    output: AgentBatchReceiptSchema,
  },
  'ai.agentDocument': {
    channel: 'ai.agentDocument',
    input: z.discriminatedUnion('operation', [
      AgentActionKeySchema.extend({ operation: z.literal('preview') }),
      AgentActionKeySchema.extend({ operation: z.literal('status') }),
      AgentActionKeySchema.extend({ operation: z.literal('save'), format: AgentFormatSchema }),
      AgentActionKeySchema.extend({ operation: z.literal('retry'), format: AgentFormatSchema }),
    ]),
    output: z
      .object({
        document: AgentDocumentSchema,
        preview: z.string().max(150_000).optional(),
        saved: z.boolean().optional(),
      })
      .strict(),
  },
  'ai.agentWebStatus': {
    channel: 'ai.agentWebStatus',
    input: z.object({ provider: AgentDataProviderSchema.optional() }).strict(),
    output: AgentWebStatusSchema,
  },
  'ai.saveAgentWebKey': {
    channel: 'ai.saveAgentWebKey',
    input: z
      .object({ key: z.string().max(4096), provider: AgentDataProviderSchema.optional() })
      .strict(),
    output: AgentWebStatusSchema,
  },
  /*
    AI 配置状态：界面据此决定「问笔记」显示什么措辞，
    以及设置页要不要提示「未配置」。
  */
  'ai.status': {
    channel: 'ai.status',
    input: z.object({}).strict(),
    output: z
      .object({
        configured: z.boolean(),
        secure: z.boolean(),
        error: z.string(),
        conversationStorageRecovered: z.boolean().optional(),
        conversationStorageUnavailable: z.boolean().optional(),
      })
      .strict(),
  },
  /*
    AI 配置（AI-09）。

    **安全边界**：密钥只从 renderer **进**、从不**出**。
    `ai.getSettings` 返回的 provider 只有 `hasKey: boolean`，永远没有密钥本身
    ——即使是加密后的形态也不给（renderer 不需要，给了就多一个泄露面）。
  */
  'ai.getSettings': {
    channel: 'ai.getSettings',
    input: z.object({}).strict(),
    output: z
      .object({
        revision: z.number().int().nonnegative(),
        providers: z.array(
          z
            .object({
              id: z.string(),
              label: z.string(),
              endpoint: z.string(),
              model: z.string(),
              stream: z.boolean(),
              timeout: z.number().int(),
              kind: ProviderKindSchema,
              /** 是否已存过密钥（**不含密钥本身**）。 */
              hasKey: z.boolean(),
            })
            .strict(),
        ),
        routing: z
          .object({
            chat: z.string(),
            judge: z.string(),
            complete: z.string(),
            organize: z.string(),
          })
          .strict(),
        /** 系统安全存储是否可用；不可用时界面只能让用户勾「仅本次运行」。 */
        secure: z.boolean(),
        error: z.string(),
      })
      .strict(),
  },
  'ai.saveProvider': {
    channel: 'ai.saveProvider',
    input: z
      .object({
        provider: z
          .object({
            id: z.string().min(1).max(64),
            label: z.string().max(80),
            endpoint: z.string().min(1).max(500),
            model: z.string().min(1).max(200),
            stream: z.boolean(),
            timeout: z.number().int().min(30).max(600),
            /** 缺省 = `chat`。已有服务不能改类型。 */
            kind: ProviderKindSchema.optional(),
          })
          .strict(),
        /** 新密钥。**只进不出**，空串表示不改。 */
        key: z.string().max(4096).optional(),
        /** 系统安全存储不可用时唯一可行的选项。 */
        sessionOnly: z.boolean().optional(),
        clearKey: z.boolean().optional(),
        /** 乐观锁：与当前 revision 不一致说明别处改过。 */
        revision: z.number().int().nonnegative().optional(),
      })
      .strict(),
    output: z.object({ revision: z.number().int() }).strict(),
  },
  /*
    连接测试（AI-14）。

    只测**已保存**的判定服务（按 id，不收 endpoint/key）：地址与密钥只在主进程里取，
    renderer 不能借这个通道把任意地址和一个密钥配成一对发出去。
    发出去的是两条写死的合成文本，不含用户的笔记。
  */
  'ai.testProvider': {
    channel: 'ai.testProvider',
    input: z.object({ id: z.string().min(1).max(64) }).strict(),
    output: z
      .object({
        ok: z.boolean(),
        /** 成功时是两条合成样例的分数；失败时是脱敏后的原因。 */
        message: z.string(),
        /** 耗时（毫秒）。 */
        ms: z.number().int().nonnegative(),
      })
      .strict(),
  },
  'ai.removeProvider': {
    channel: 'ai.removeProvider',
    input: z.object({ id: z.string().min(1).max(64) }).strict(),
    output: z.object({ revision: z.number().int() }).strict(),
  },
  'ai.setRouting': {
    channel: 'ai.setRouting',
    input: z
      .object({
        routing: z
          .object({
            chat: z.string().optional(),
            judge: z.string().optional(),
            complete: z.string().optional(),
            organize: z.string().optional(),
          })
          .strict(),
      })
      .strict(),
    output: z.object({ revision: z.number().int() }).strict(),
  },
} as const;

/**
 * 主进程 → 渲染进程的**推送事件**（AI-11）。
 *
 * 不进 `IpcContracts`：那张表的每一项都是「请求 → 响应」，启动时会逐项检查是否有处理器。
 * 事件是单向的，渲染进程只能订阅、不能发送，所以单独声明。
 *
 * 推累计全文与阶段；UI-08 按用户要求增加有上限的库内文件名进度。
 * 仅发请求窗口，不带证据正文，不记录到日志或遥测。
 */
export const AI_ASK_EVENT_CHANNEL = 'ai.askProgress' as const;

export const AiAskEventSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('plan'),
      requestId: z.string().min(1).max(64),
      plan: AgentPlanSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('retrieval'),
      requestId: z.string().min(1).max(64),
      phase: z.enum(['candidate', 'selected']),
      hop: z.number().int().nonnegative(),
      paths: z.array(ScopePath.min(1)).max(32),
      total: z.number().int().nonnegative(),
    })
    .strict(),
  /** 回答的累计全文（不是增量）。丢一个事件不会让文字残缺。 */
  z
    .object({
      type: z.literal('text'),
      requestId: z.string().min(1).max(64),
      text: z.string().max(70_000),
    })
    .strict(),
  /** 阶段切换，界面据此显示「正在检索 / 正在判定 / 正在生成」。 */
  z
    .object({
      type: z.literal('stage'),
      requestId: z.string().min(1).max(64),
      stage: z.enum(['retrieve', 'judge', 'generate']),
    })
    .strict(),
]);

export type AiAskEvent = z.infer<typeof AiAskEventSchema>;
