/**
 * 外部 AI（MCP）设置页的 IPC 契约（MCP-05）。
 *
 * 设置只存「用户想要什么」（读写开关、排除目录），**不存任何密钥**。
 * 真正生效的配置在用户复制进 Claude 等客户端的那份命令/JSON 里，
 * 由环境变量传给 MCP 进程（见 ADR 0098：为什么不让 MCP 进程自己读配置文件）。
 */

import { z } from 'zod';

/** 目录前缀：相对笔记库、不含 `..`、非绝对路径、非隐藏段，数量与长度有限。 */
export const McpFolderSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !value.includes('\0'), '不能含空字符')
  .refine((value) => !/^([A-Za-z]:|[\\/])/.test(value), '必须是相对笔记库的路径')
  .refine((value) => !value.split(/[\\/]/).includes('..'), '不能含 ..');

export const McpSettingsSchema = z
  .object({
    /** 是否允许外部 Agent 写入（需要 Pro；非 Pro 时这个值不生效）。 */
    allowWrite: z.boolean(),
    /** 对外部 Agent 不可见的目录。 */
    exclude: z.array(McpFolderSchema).max(50),
  })
  .strict();

export type McpSettings = z.infer<typeof McpSettingsSchema>;

/** 支持生成配置的客户端。 */

export const MCP_CONTRACTS = {
  'mcp.getSettings': {
    channel: 'mcp.getSettings',
    input: z.object({}).strict(),
    output: z
      .object({
        settings: McpSettingsSchema,
        /** 当前是不是 Pro。界面据此显示「读写需要升级」，真正的判定在这里生成配置时做。 */
        pro: z.boolean(),
        /** 打包产物是否在预期位置（开发模式下没有）。 */
        scriptAvailable: z.boolean(),
        /** 有没有打开的笔记库。没有就没有东西可暴露。 */
        hasVault: z.boolean(),
      })
      .strict(),
  },
  'mcp.saveSettings': {
    channel: 'mcp.saveSettings',
    input: McpSettingsSchema,
    output: McpSettingsSchema,
  },
  'mcp.buildConfig': {
    channel: 'mcp.buildConfig',
    // 不再按客户端生成：一句话交给任何 Agent，由 Agent 自己完成配置。
    input: z.object({}).strict(),
    output: z
      .object({
        /** 一句话指令：用户复制后交给 Agent，Agent 自己把 zznote 加进它的 MCP 配置。 */
        text: z.string(),
        /** 这份指令实际生效的权限；非 Pro 时即使勾了读写，这里也是 `read`。 */
        effective: z.enum(['read', 'readwrite']),
        /** 给用户看的补充说明（如勾了读写但不是 Pro）。 */
        note: z.string(),
      })
      .strict(),
  },
} as const;
