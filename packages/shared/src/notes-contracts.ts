/**
 * 模板、每日笔记、收集箱、历史版本的 IPC 契约（ED-06）。
 *
 * 从 `ipc.ts` 抽出来：主契约表已经接近 400 行上限，而这块是完整的一组功能
 * （template / daily / capture / history），独立后主表只剩笔记库与检索通道。
 */

import { z } from 'zod';
import { isValidAccelerator } from './accelerator';

/** `ipc.ts` 里的相对路径规则（这里重复声明避免循环依赖）。 */
const RelPath = z.string().max(4096);

/** ED-06 通道。 */
export const NOTES_CONTRACTS = {
  // ED-06：模板、每日笔记、收集箱、历史版本。
  'template.list': {
    channel: 'template.list',
    input: z.object({}).strict(),
    output: z
      .object({
        templates: z.array(z.object({ name: z.string(), relPath: z.string() }).strict()),
      })
      .strict(),
  },
  'template.render': {
    channel: 'template.render',
    input: z
      .object({ relPath: RelPath, title: z.string().max(200), date: z.string().max(40).optional() })
      .strict(),
    output: z
      .object({
        content: z.string(),
        /** 光标偏移（`{{cursor}}` 的位置）；`null` 表示没有占位符。 */
        cursor: z.number().int().nonnegative().nullable(),
      })
      .strict(),
  },
  'daily.open': {
    channel: 'daily.open',
    input: z.object({ date: z.string().max(40).optional() }).strict(),
    output: z.object({ relPath: z.string(), created: z.boolean() }).strict(),
  },
  'capture.append': {
    channel: 'capture.append',
    input: z.object({ text: z.string().min(1).max(100_000) }).strict(),
    output: z.object({ relPath: z.string(), appended: z.literal(true) }).strict(),
  },
  // ED-08：全局快速记录小窗。小窗加载的是同一份 renderer 代码、同一个沙箱和 preload，
  // 信任级别与主窗口相同，并没有被收窄到只有这几个通道；这里只是它用到的通道。
  'capture.state': {
    channel: 'capture.state',
    input: z.object({}).strict(),
    output: z
      .object({
        /** 有没有可写入的笔记库。没有时小窗要告诉用户去主窗口打开。 */
        hasVault: z.boolean(),
        /** 记到哪个笔记库（只给显示名，不给路径）。 */
        vaultName: z.string().nullable(),
        accelerator: z.string(),
        shortcutEnabled: z.boolean(),
        /** 全局快捷键当前是否注册成功（被别的软件占用时为 false）。 */
        shortcutRegistered: z.boolean(),
      })
      .strict(),
  },
  'capture.open': {
    channel: 'capture.open',
    input: z.object({}).strict(),
    output: z.object({ shown: z.literal(true) }).strict(),
  },
  'capture.hide': {
    channel: 'capture.hide',
    input: z.object({}).strict(),
    output: z.object({ hidden: z.literal(true) }).strict(),
  },
  'capture.getPrefs': {
    channel: 'capture.getPrefs',
    input: z.object({}).strict(),
    output: z
      .object({
        globalShortcut: z.boolean(),
        accelerator: z.string(),
        registered: z.boolean(),
      })
      .strict(),
  },
  'capture.setPrefs': {
    channel: 'capture.setPrefs',
    // 两个字段都可选：只改开关，或只改快捷键。至少要有一个，否则是空操作，没必要。
    input: z
      .object({
        globalShortcut: z.boolean().optional(),
        accelerator: z
          .string()
          .refine(isValidAccelerator, { message: '快捷键格式不对，需要修饰键加一个主键' })
          .optional(),
      })
      .strict()
      .refine((value) => value.globalShortcut !== undefined || value.accelerator !== undefined, {
        message: '至少要指定开关或快捷键',
      }),
    output: z
      .object({
        globalShortcut: z.boolean(),
        accelerator: z.string(),
        registered: z.boolean(),
      })
      .strict(),
  },
  'history.list': {
    channel: 'history.list',
    input: z.object({ relPath: RelPath }).strict(),
    output: z
      .object({
        snapshots: z.array(
          z
            .object({ at: z.number().int().nonnegative(), size: z.number().int().nonnegative() })
            .strict(),
        ),
      })
      .strict(),
  },
  'history.read': {
    channel: 'history.read',
    input: z
      .object({
        relPath: RelPath,
        /** 快照时间戳，与 `history.list` 返回的 `at` 对应。 */
        at: z.number().int().nonnegative(),
      })
      .strict(),
    output: z.object({ content: z.string() }).strict(),
  },
  'history.restore': {
    channel: 'history.restore',
    input: z.object({ relPath: RelPath, at: z.number().int().nonnegative() }).strict(),
    output: z.object({ restored: z.literal(true), content: z.string() }).strict(),
  },
} as const;

/** 主进程 → 小窗：小窗被唤出。事件不进 `IpcContracts`（单向、无入参、无返回）。 */
export const CAPTURE_SHOWN_CHANNEL = 'capture.shown' as const;
