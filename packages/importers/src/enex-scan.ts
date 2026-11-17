/**
 * ENEX 的 scan 阶段：流式解析 + 产出计划项（IMP-04）。
 *
 * 从 `enex-importer.ts` 拆出来：那边的 `run` 也要解析，两处共享
 * 「note → 计划项」的命名规则，放一起会让文件超行数上限。
 */

import type { ImportContext, PlanItem } from './types';
import { parseEnex, renderEnexNote, type EnexNote } from './enex';

/** 附件统一放笔记同级的 `附件/` 目录。 */
const ATTACHMENTS_DIR = '附件';

/** scan 的产物。 */
export interface EnexScanResult {
  items: PlanItem[];
  warnings: string[];
}

/** 笔记的安全文件名（印象笔记的标题可能含 `/` 等非法字符）。 */
function noteFileName(note: EnexNote, index: number): string {
  const cleaned = note.title
    .replace(/[/\\?%*:|"<>\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned !== '' ? `${cleaned}.md` : `未命名 ${String(index + 1).padStart(3, '0')}.md`;
}

/**
 * 解析全部笔记并产出计划项。
 *
 * source 用 `note:N` / `resource:N:hash` 这样的**虚拟路径**——ENEX 是单文件，
 * 没有真实的逐条目源路径。run 阶段靠同样的规则找回来。
 */
export async function enexToPlanItems(
  raw: string,
  ctx: ImportContext,
  base: string,
): Promise<EnexScanResult> {
  const items: PlanItem[] = [];
  const warnings: string[] = [];
  const usedNames = new Set<string>();

  let index = 0;
  for await (const note of parseEnex(raw, ctx.signal)) {
    const fileName = uniqueName(noteFileName(note, index), usedNames);
    const noteTarget = `${base}/${fileName}`;
    const noteExists = await ctx.target.exists(noteTarget);
    // 大小估算：正文长度 + 附件 base64 的 3/4（解码后体积）。
    const noteSize =
      note.content.length +
      note.resources.reduce((sum, r) => sum + Math.floor(r.base64.length * 0.75), 0);
    items.push({
      source: `note:${index}`,
      targetPath: noteTarget,
      kind: 'note',
      size: noteSize,
      ...(noteExists ? { conflict: 'exists' as const } : {}),
    });

    for (const resource of note.resources) {
      if (resource.base64 === '') {
        warnings.push(`第 ${index + 1} 条笔记有资源 ${resource.fileName} 但没有数据，已跳过`);
        continue;
      }
      const target = `${base}/${ATTACHMENTS_DIR}/${resource.fileName}`;
      const exists = await ctx.target.exists(target);
      items.push({
        source: `resource:${index}:${resource.hash}`,
        targetPath: target,
        kind: 'attachment',
        size: Math.floor(resource.base64.length * 0.75),
        ...(exists ? { conflict: 'exists' as const } : {}),
      });
    }
    index += 1;
  }

  if (index === 0) warnings.push('文件里没有找到笔记（可能是损坏的导出或空笔记本）');
  return { items, warnings };
}

/** 同名笔记去重（印象笔记允许同标题，文件系统不允许）。 */
function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let counter = 2;
  let candidate = `${stem} (${counter})${ext}`;
  while (used.has(candidate)) {
    counter += 1;
    candidate = `${stem} (${counter})${ext}`;
  }
  used.add(candidate);
  return candidate;
}

/** 供 run 复用的渲染（避免 import 循环）。 */
export { renderEnexNote };
