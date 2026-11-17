/**
 * 标签规则的增量迁移（IDX-03）。
 *
 * ## 为什么不走「删库重建」
 *
 * 标签规则改了，存量索引里的错标签不会自己消失：增量索引按 `mtime+size`
 * 判断文件有没有变，没变的文件根本不会重新抽标签。而整库重建对大库不可接受——
 * 实测一个 24.6 万文件的库，索引文件 12GB，重建要重新分词、切块、写 FTS。
 *
 * 标签只是索引里的一张小表，修它不需要碰分词与切块的数据，所以单独迁移：
 *
 * 1. 删掉所有**非 md 文件**的标签（规则改为只有笔记有标签）；
 * 2. 对 **md 文件**按新规则重新抽标签并重写。md 很少（笔记库里通常几百到几千篇），
 *    逐篇读盘的代价可以接受。
 *
 * 整个迁移在**一个事务**里：中途失败回滚，库保持迁移前的状态，下次打开重试。
 * 版本号写在 `meta` 表，成功才更新；这样已经迁移过的库打开时是一次 SELECT，没有额外开销。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseFrontmatter } from '@zznote/core';
import type { DatabaseSync } from 'node:sqlite';

import { tagsFor } from './kinds';
import { markPdfsForReextraction } from './pdf-text';

/** 标签规则版本。规则（`parseTags` 或 `tagsFor`）任何变化都要 +1。 */
export const TAG_RULES_VERSION = 2;

const META_KEY = 'tag_rules_version';

/** 迁移结果（给日志与测试看）。 */
export interface TagMigrationResult {
  /** 是否执行了迁移（已是最新版本时为 false）。 */
  migrated: boolean;
  /** 删掉的非 md 标签记录数。 */
  removedRows: number;
  /** 重写了标签的 md 文件数。 */
  rewrittenFiles: number;
  /** 读不到、被跳过的 md 文件数（保留它们原有的标签，不清空）。 */
  skippedFiles: number;
}

const NOTHING: TagMigrationResult = {
  migrated: false,
  removedRows: 0,
  rewrittenFiles: 0,
  skippedFiles: 0,
};

/** 当前库的标签规则版本；没记录视为 1（IDX-03 之前的库）。 */
export function storedTagRulesVersion(db: DatabaseSync): number {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_KEY);
  const value = typeof row?.value === 'string' ? Number(row.value) : 1;
  return Number.isInteger(value) ? value : 1;
}

/**
 * 迁移到当前标签规则。**幂等**：已是最新版本直接返回。
 *
 * 读不到的 md（外部删了、权限）**保留原有标签**而不是清空：
 * 「读不到」不等于「没有标签」，清空会让一次瞬时的 IO 错误变成数据丢失。
 * 这种文件随后被 watcher 或下次编辑重新索引时会自然更新。
 */
export async function migrateTagRules(
  db: DatabaseSync,
  vaultRoot: string,
): Promise<TagMigrationResult> {
  if (storedTagRulesVersion(db) >= TAG_RULES_VERSION) return NOTHING;

  // 先在事务外把 md 的新标签算好：读盘是异步的，而事务内只做同步写入，
  // 这样库的写锁只占很短一段，不会在读几千个文件期间一直持有。
  const notes = db
    .prepare("SELECT id, path FROM files WHERE kind = 'md'")
    .all()
    .map((row) => ({ id: Number(row.id), path: String(row.path) }));

  const fresh = new Map<number, string[]>();
  let skippedFiles = 0;
  for (const note of notes) {
    try {
      const content = await readFile(path.join(vaultRoot, note.path), 'utf8');
      const frontmatter = parseFrontmatter(content);
      fresh.set(note.id, tagsFor('md', frontmatter.body, frontmatter.known.tags ?? []));
    } catch {
      skippedFiles += 1;
    }
  }

  let removedRows: number;
  db.exec('BEGIN');
  try {
    const removed = db
      .prepare("DELETE FROM tags WHERE file_id IN (SELECT id FROM files WHERE kind <> 'md')")
      .run();
    removedRows = Number(removed.changes);

    const deleteTags = db.prepare('DELETE FROM tags WHERE file_id = ?');
    const insertTag = db.prepare('INSERT INTO tags(file_id, tag) VALUES(?, ?)');
    for (const [fileId, tags] of fresh) {
      deleteTags.run(fileId);
      for (const tag of new Set(tags)) insertTag.run(fileId, tag);
    }

    db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)').run(
      META_KEY,
      String(TAG_RULES_VERSION),
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return { migrated: true, removedRows, rewrittenFiles: fresh.size, skippedFiles };
}

/**
 * 带兜底的迁移：失败不抛，交给 `onError`，返回是否成功。
 *
 * 迁移只影响标签面板与「相关」的共同标签信号，搜索与问答不依赖它，
 * 所以它出错不该让索引整体不可用。失败时版本号没写进去，下次打开会重试。
 */
export async function migrateTagRulesSafely(
  db: DatabaseSync,
  vaultRoot: string,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  try {
    await migrateTagRules(db, vaultRoot);
    return true;
  } catch (error) {
    onError?.(error);
    return false;
  }
}

/**
 * 打开索引时要做的全部存量迁移，统一入口（IDX-03 标签规则、AI-13 PDF 正文）。
 *
 * 各项迁移互相独立：一项失败不影响另一项。返回是否**全部**成功——
 * 任何一项失败都让调用方「下次再试」，已成功的那项靠自己的版本号保证幂等。
 */
export async function runIndexMigrations(
  db: DatabaseSync,
  vaultRoot: string,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  const tags = await migrateTagRulesSafely(db, vaultRoot, onError);
  let pdf = true;
  try {
    markPdfsForReextraction(db);
  } catch (error) {
    pdf = false;
    onError?.(error);
  }
  return tags && pdf;
}
