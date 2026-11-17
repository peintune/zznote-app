/**
 * 标签只认笔记（IDX-03）。
 *
 * 场景全部来自对真实笔记库索引的实测：
 * - 一个库的 303 个标签全部来自 HTML 里的 CSS id（`s0`、`nav-dots`），md 贡献 0 个；
 * - 另一个库 13.1 万条标签记录里 13.0 万来自代码（`#include`、`#define`、`#/`）；
 * - md 的目录锚点 `[Security](#security)` 被当成标签。
 *
 * 迁移用**真实索引库 + 真实磁盘文件**测，不用假数据：迁移要读盘、要写事务，
 * 假数据测不出「读不到的文件会不会被清空」这类行为。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { VaultIndexer } from '../src/indexer';
import { tagsFor } from '../src/kinds';
import { openIndexDatabase } from '../src/schema';
import { TAG_RULES_VERSION, migrateTagRules, storedTagRulesVersion } from '../src/tag-migration';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function vault(notes: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-tags-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(notes)) {
    const file = path.join(root, relPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return root;
}

/** 读出整库的 `标签 → 文件` 映射，断言用。 */
function tagTable(root: string): { tag: string; path: string }[] {
  const { db } = openIndexDatabase(root);
  try {
    return db
      .prepare('SELECT t.tag AS tag, f.path AS path FROM tags t JOIN files f ON f.id = t.file_id')
      .all()
      .map((row) => ({ tag: String(row.tag), path: String(row.path) }))
      .sort((a, b) => `${a.path}${a.tag}`.localeCompare(`${b.path}${b.tag}`));
  } finally {
    db.close();
  }
}

describe('tagsFor：只有 md 有标签', () => {
  it('md 的正文标签与 frontmatter 标签都收', () => {
    expect(tagsFor('md', '正文 #阅读/论文', ['ai'])).toEqual(['阅读/论文', 'ai']);
  });

  it.each(['code', 'html', 'text', 'docx', 'pptx', 'xlsx', 'pdf', 'image', 'other'])(
    '%s 文件没有标签，即使内容里有 #词',
    (kind) => {
      expect(tagsFor(kind, '#include <a.h>\n#searchInput { }\n#真标签', ['tags字段'])).toEqual([]);
    },
  );
});

describe('建索引：不同类型文件里的 #', () => {
  it('C 预处理、CSS 选择器、HTML 里的 id 都不再产生标签，md 的真标签保留', async () => {
    const root = vault({
      'a.md': '# 读书笔记\n\n今天读了 #阅读/论文 和 #待办。\n',
      'lib.h': '#ifndef X_H\n#define X_H\n#include <stdio.h>\n#endif\n',
      'style.css': '#searchInput { color: red; }\n#nav-dots { }\n',
      'page.html': '<div id="s0">x</div>\n<style>#s1 { }</style>\n',
      'notes.txt': '待办事项 #todo 和 #ref-E1\n',
    });
    const indexer = new VaultIndexer({ vaultRoot: root });
    await indexer.reindexAll();
    indexer.close();

    const rows = tagTable(root);
    expect(rows.map((row) => row.path)).toEqual(['a.md', 'a.md']);
    expect(rows.map((row) => row.tag).sort()).toEqual(['待办', '阅读/论文']);
  });

  it('md 里的目录锚点与孤立符号不算标签', async () => {
    const root = vault({
      'README.md': '* [安全](#security)\n* [构建](#building-nodejs)\n\n路由 #/ 是首页。\n#真标签\n',
    });
    const indexer = new VaultIndexer({ vaultRoot: root });
    await indexer.reindexAll();
    indexer.close();

    expect(tagTable(root).map((row) => row.tag)).toEqual(['真标签']);
  });
});

describe('存量索引迁移', () => {
  /** 造一个「IDX-03 之前」的库：先正常建索引，再把旧规则下会产生的错标签直接写进去。 */
  async function legacyVault(): Promise<string> {
    const root = vault({
      'a.md': '今天 #阅读 和 [目录](#anchor)\n',
      'b.md': '#待办\n',
      'lib.h': '#define MAX 1\n',
      'page.html': '<div id="s0"></div>\n',
    });
    const indexer = new VaultIndexer({ vaultRoot: root });
    await indexer.reindexAll();
    indexer.close();

    const { db } = openIndexDatabase(root);
    const id = (p: string): number =>
      Number(db.prepare('SELECT id FROM files WHERE path = ?').get(p)?.id);
    const insert = db.prepare('INSERT INTO tags(file_id, tag) VALUES(?, ?)');
    insert.run(id('lib.h'), 'define');
    insert.run(id('lib.h'), 'include');
    insert.run(id('page.html'), 's0');
    insert.run(id('page.html'), 'nav-dots');
    insert.run(id('a.md'), 'anchor'); // 旧规则把目录锚点当标签
    insert.run(id('a.md'), '/'); // 旧规则把孤立斜杠当标签
    // 回到「迁移前」：删掉版本记录（IDX-03 之前的库没有这条）。
    db.prepare("DELETE FROM meta WHERE key = 'tag_rules_version'").run();
    db.close();
    return root;
  }

  it('清掉非 md 的标签与 md 里的错标签，保留真标签', async () => {
    const root = await legacyVault();
    const { db } = openIndexDatabase(root);
    try {
      expect(storedTagRulesVersion(db)).toBe(1);
      const result = await migrateTagRules(db, root);

      expect(result.migrated).toBe(true);
      expect(result.removedRows).toBe(4); // lib.h 两条 + page.html 两条
      expect(result.rewrittenFiles).toBe(2); // a.md、b.md
      expect(storedTagRulesVersion(db)).toBe(TAG_RULES_VERSION);
    } finally {
      db.close();
    }
    expect(tagTable(root)).toEqual([
      { tag: '阅读', path: 'a.md' },
      { tag: '待办', path: 'b.md' },
    ]);
  });

  it('幂等：第二次什么都不做', async () => {
    const root = await legacyVault();
    const { db } = openIndexDatabase(root);
    try {
      await migrateTagRules(db, root);
      const second = await migrateTagRules(db, root);
      expect(second).toEqual({
        migrated: false,
        removedRows: 0,
        rewrittenFiles: 0,
        skippedFiles: 0,
      });
    } finally {
      db.close();
    }
  });

  it('读不到的 md 保留它原有的标签，不清空', async () => {
    const root = await legacyVault();
    // 索引里有 b.md，但磁盘上它没了（外部删除、权限、挂载点掉线）。
    unlinkSync(path.join(root, 'b.md'));

    const { db } = openIndexDatabase(root);
    try {
      const result = await migrateTagRules(db, root);
      expect(result.skippedFiles).toBe(1);
      expect(result.rewrittenFiles).toBe(1);
    } finally {
      db.close();
    }
    // 「读不到」不等于「没有标签」：b.md 的 `待办` 还在。
    expect(tagTable(root).map((row) => `${row.path}:${row.tag}`)).toEqual([
      'a.md:阅读',
      'b.md:待办',
    ]);
  });

  it('不改动笔记文件本身（规则 9）', async () => {
    const root = await legacyVault();
    const before = path.join(root, 'a.md');
    const { statSync, readFileSync } = await import('node:fs');
    const mtime = statSync(before).mtimeMs;
    const content = readFileSync(before, 'utf8');

    const { db } = openIndexDatabase(root);
    try {
      await migrateTagRules(db, root);
    } finally {
      db.close();
    }
    expect(statSync(before).mtimeMs).toBe(mtime);
    expect(readFileSync(before, 'utf8')).toBe(content);
  });

  it('VaultIndexer 打开旧库时自动迁移，搜索不受影响', async () => {
    const root = await legacyVault();
    const indexer = new VaultIndexer({ vaultRoot: root });
    try {
      // 任何经过 sync() 的调用都会触发一次迁移。
      const hits = await indexer.search('阅读');
      expect(hits.length).toBeGreaterThan(0);
      expect(await indexer.allTags()).toEqual([
        { tag: '待办', count: 1 },
        { tag: '阅读', count: 1 },
      ]);
    } finally {
      indexer.close();
    }
  });

  it('迁移失败（事务回滚）后库保持迁移前状态，版本号不更新', async () => {
    const root = await legacyVault();
    const { db } = openIndexDatabase(root);
    try {
      // 让写入阶段必然失败：删掉 meta 表，写版本号时报错。
      db.exec('DROP TABLE meta');
      await expect(migrateTagRules(db, root)).rejects.toThrow();
      // 回滚：非 md 的错标签还在（没有「删了一半」的状态）。
      const left = Number(
        db
          .prepare(
            "SELECT count(*) AS n FROM tags WHERE file_id IN (SELECT id FROM files WHERE kind <> 'md')",
          )
          .get()?.n,
      );
      expect(left).toBe(4);
    } finally {
      db.close();
    }
  });
});
