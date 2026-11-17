/**
 * 评测数据集的加载与校验（RET-03）。
 *
 * 数据集是**人工标注**的产物，最容易出的错不是代码 bug，而是标注本身错了：
 * gold 里的路径拼错、指向不存在的文件、同一题重复、某类题缺失。
 * 这些错如果不在评测开始前拦下来，跑出来的分数就是「看起来很专业但完全不真」的。
 *
 * 所以校验放在这里且**故意严格**：宁可让评测跑不起来，也不产出一个可能误导决策的分数。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { EvalQuestion } from './metrics';

/** 一道题的 raw 形状（数据集文件里的样子，字段可能有拼写错误，所以要校验）。 */
interface RawQuestion {
  id?: unknown;
  query?: unknown;
  gold?: unknown;
  kind?: unknown;
  note?: unknown;
}

/** 数据集校验失败。`problems` 一次性列出全部问题，避免「修一个报一个」。 */
export class DatasetError extends Error {
  constructor(
    readonly datasetPath: string,
    readonly problems: readonly string[],
  ) {
    super(`数据集 ${datasetPath} 有 ${problems.length} 个问题：\n- ${problems.join('\n- ')}`);
    this.name = 'DatasetError';
  }
}

const KINDS = new Set(['single', 'multi-hop', 'synonym']);

/**
 * 校验并规范化一个数据集。
 *
 * `existingPaths` 是笔记库里实际存在的文件（相对路径）。传空数组表示跳过
 * 「gold 是否指向真实文件」这条检查——只有单元测试会这么用。
 */
export function validateDataset(
  raw: unknown,
  options: { datasetPath: string; existingPaths?: readonly string[] },
): EvalQuestion[] {
  const problems: string[] = [];
  const list = Array.isArray(raw) ? raw : (raw as { questions?: unknown })?.questions;

  if (!Array.isArray(list)) {
    throw new DatasetError(options.datasetPath, ['顶层必须是数组，或含 `questions` 数组的对象']);
  }
  if (list.length === 0) {
    throw new DatasetError(options.datasetPath, ['数据集为空']);
  }

  const existing = options.existingPaths ? new Set(options.existingPaths) : null;
  const seenIds = new Set<string>();
  const questions: EvalQuestion[] = [];

  list.forEach((item: RawQuestion, index) => {
    const where = `第 ${index + 1} 题`;
    if (typeof item !== 'object' || item === null) {
      problems.push(`${where}：不是对象`);
      return;
    }

    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (id === '') problems.push(`${where}：缺少 id`);
    else if (seenIds.has(id)) problems.push(`${where}：id 重复（${id}）`);
    else seenIds.add(id);

    const query = typeof item.query === 'string' ? item.query.trim() : '';
    if (query === '') problems.push(`${where}：缺少 query`);

    const gold = Array.isArray(item.gold)
      ? item.gold.filter(
          (entry): entry is string => typeof entry === 'string' && entry.trim() !== '',
        )
      : [];
    if (gold.length === 0) problems.push(`${where}：gold 必须是非空路径数组`);

    const kind = typeof item.kind === 'string' ? item.kind : '';
    if (!KINDS.has(kind)) {
      problems.push(
        `${where}：kind 必须是 single / multi-hop / synonym 之一，实际 "${String(item.kind)}"`,
      );
    }

    // 多跳题至少要有 2 个 gold，否则它测不出「跨笔记」。
    if (kind === 'multi-hop' && gold.length < 2) {
      problems.push(`${where}：kind 标为 multi-hop 但 gold 只有 ${gold.length} 个（至少要 2 个）`);
    }
    // 单跳题给多个 gold 说明标注时把「相关」当成了「必需」，会让 recall 虚高。
    if (kind === 'single' && gold.length > 1) {
      problems.push(`${where}：kind 标为 single 但 gold 有 ${gold.length} 个，应改用 multi-hop`);
    }

    if (existing) {
      for (const target of gold) {
        if (!existing.has(target))
          problems.push(`${where}：gold 里的 "${target}" 在笔记库里不存在`);
      }
    }

    if (
      problems.length === 0 ||
      (id !== '' && query !== '' && gold.length > 0 && KINDS.has(kind))
    ) {
      questions.push({
        id,
        query,
        gold,
        kind: kind as EvalQuestion['kind'],
        ...(typeof item.note === 'string' && item.note.trim() !== '' ? { note: item.note } : {}),
      });
    }
  });

  if (problems.length > 0) throw new DatasetError(options.datasetPath, problems);

  // 题型覆盖检查：缺某一类会让对比失去意义（例如没有多跳题就测不出 deep 的价值）。
  for (const kind of KINDS) {
    if (!questions.some((question) => question.kind === kind)) {
      problems.push(`数据集缺少 kind=${kind} 的题`);
    }
  }
  if (problems.length > 0) throw new DatasetError(options.datasetPath, problems);

  return questions;
}

/** 从磁盘读一个数据集文件（JSON）。 */
export async function loadDataset(
  filePath: string,
  options: { existingPaths?: readonly string[] } = {},
): Promise<EvalQuestion[]> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new DatasetError(filePath, [`读不到文件：${(error as Error).message}`]);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new DatasetError(filePath, [`不是合法 JSON：${(error as Error).message}`]);
  }

  return validateDataset(raw, { datasetPath: filePath, existingPaths: options.existingPaths });
}

/** 数据集目录下的全部 `.json`（按文件名排序，保证 run 可复现）。 */
export async function listDatasets(directory: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => path.join(directory, entry.name))
    .sort();
}
