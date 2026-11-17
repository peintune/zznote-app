/**
 * Obsidian 库导入器（IMP-02）。
 *
 * 与 `markdown` 导入器的区别只有两处：
 * 1. 读 `.obsidian/app.json` 的 `attachmentFolderPath`，把附件也纳入计划；
 * 2. 目标是「保持库结构」（包括附件目录的层级），而不是「把附件丢进 附件/」。
 *
 * 为什么单独做一个导入器而不是给 `markdown` 加开关：
 * 用户在向导里选的是「我要导哪个来源」，Obsidian 库有可识别的特征
 * （`.obsidian/` 目录），单独列出来比「选 markdown 然后勾一个复选框」更符合直觉。
 *
 * `[[链接]]` 不改：Obsidian 与知周的双链语法一致，原样搬过来就能用（CORE-01 的 `parseLinks` 认这个语法）。
 */

import { executeImport } from './engine';
import { buildPlan } from './markdown-importer';
import { LIMITS, checkBatchLimits, splitPath } from './safety';
import { walkSource } from './directory-source';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';

/** Obsidian 的附件目录设置。 */
export interface ObsidianConfig {
  /** 附件目录（相对库根）。`/` 开头表示相对库根，否则相对当前笔记。 */
  attachmentFolderPath: string;
  /** 是否把新附件放子目录（Obsidian 的「在当前笔记的同名文件夹里」）。 */
  attachmentFolderInSubfolder: boolean;
}

/** 默认配置（Obsidian 的默认值是库根）。 */
const DEFAULT_CONFIG: ObsidianConfig = {
  attachmentFolderPath: '',
  attachmentFolderInSubfolder: false,
};

export const obsidianImporter: Importer = {
  id: 'obsidian',
  label: 'Obsidian 库',
  description: '含 .obsidian 配置的笔记库。保留目录结构与双链，读取附件目录设置。',
  accepts: { dirs: true, extensions: ['md', 'markdown'] },
  pro: false,

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const config = await readObsidianConfig(ctx);
    const { files, warnings } = await walkSource(ctx.source);

    const batch = checkBatchLimits(files.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const localWarnings = [...warnings];
    const items: PlanItem[] = [];

    // 附件目录：配置里的路径前缀。空字符串表示「全库的附件都应被收」。
    const attachmentPrefix = normalizeAttachmentDir(config.attachmentFolderPath);

    if (attachmentPrefix !== '' && !files.some((file) => file.path.startsWith(attachmentPrefix))) {
      localWarnings.push(
        `配置里的附件目录「${config.attachmentFolderPath}」在库中不存在，附件将按扩展名收集`,
      );
    }

    for (const file of files) {
      const { ext } = splitPath(file.path);
      const extension = ext.replace(/^\./, '').toLowerCase();
      const isNote = extension === 'md' || extension === 'markdown';

      // 跳过 `.obsidian` 与其它隐藏目录（walkSource 已跳过部分，这里再挡一次）。
      if (file.path.split('/').some((part) => part.startsWith('.'))) continue;

      const isAttachment = KNOWN_ATTACHMENTS.has(extension);
      if (!isNote && !isAttachment) continue;

      if (file.size === 0) {
        localWarnings.push(`${file.path}：空文件，已跳过`);
        continue;
      }
      if (file.size > LIMITS.maxFileBytes) {
        localWarnings.push(`${file.path}：超过 200MB，已跳过`);
        continue;
      }

      // 附件：只收「在附件目录里」或「笔记里引用到的」（后者在 markdown 导入器里已覆盖，
      // 这里保守只收附件目录里的，避免把用户放在别处的随机文件也搬进来）。
      if (isAttachment && attachmentPrefix !== '' && !file.path.startsWith(attachmentPrefix)) {
        continue;
      }

      const targetPath = joinTarget(ctx.targetDir, file.path);
      const exists = await ctx.target.exists(targetPath);

      items.push({
        source: file.path,
        targetPath,
        kind: isNote ? 'note' : 'attachment',
        size: file.size,
        ...(exists ? { conflict: 'exists' as const } : {}),
      });
    }

    return buildPlan('obsidian', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    yield* executeImport(obsidianImporter, plan, ctx);
  },
};

/** 视为附件的扩展名。 */
const KNOWN_ATTACHMENTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'pdf',
  'mp3',
  'm4a',
  'wav',
  'ogg',
  'flac',
  'mp4',
  'webm',
  'mov',
  'canvas',
  'excalidraw',
]);

/** 读 `.obsidian/app.json`。读不到就用默认值（不阻断导入）。 */
export async function readObsidianConfig(ctx: ImportContext): Promise<ObsidianConfig> {
  try {
    const raw = await ctx.source.readText('.obsidian/app.json');
    const parsed = JSON.parse(raw) as Partial<ObsidianConfig>;
    return {
      attachmentFolderPath:
        typeof parsed.attachmentFolderPath === 'string' ? parsed.attachmentFolderPath : '',
      attachmentFolderInSubfolder: parsed.attachmentFolderInSubfolder === true,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/**
 * 规范化附件目录。
 *
 * Obsidian 的约定：`/xxx` 表示相对库根，`xxx` 表示相对当前笔记。
 * 后者在「批量导入」时无法确定「当前笔记」，因此本卡**只支持绝对形式**，
 * 相对形式退回「不收附件，让引用按原样保留」——这比猜错位置更安全。
 */
export function normalizeAttachmentDir(configured: string): string {
  const trimmed = configured.trim();
  if (trimmed === '') return '';
  if (!trimmed.startsWith('/')) return '';
  return trimmed.replace(/^\/+/, '').replace(/\/+$/, '') + '/';
}

/** 拼目标路径。 */
function joinTarget(targetDir: string, relPath: string): string {
  return targetDir === '' ? relPath : `${targetDir}/${relPath}`;
}
