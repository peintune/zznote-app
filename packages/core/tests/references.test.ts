/**
 * 引用更新（CORE-02）。
 *
 * 验收要求（手册 12）：
 * 重命名 A.md 后，所有 `[[A]]`、`[[A|x]]`、`[[A#h]]`、`![[A]]`、`](A.md)` 都会更新。
 * 关键的**不能改**：代码块里的字面量、正文里恰好出现的同名文字、指向其它文件的引用。
 */

import { describe, expect, it } from 'vitest';

import { buildRenameMap, collectReferenceEdits, rewriteReferences } from '../src/references';

const MAP = buildRenameMap('旧标题.md', '新标题.md');

describe('buildRenameMap', () => {
  it('从路径取出名字并去掉扩展名', () => {
    expect(MAP).toEqual({
      fromName: '旧标题',
      toName: '新标题',
      fromPath: '旧标题.md',
      toPath: '新标题.md',
    });
  });

  it('子目录路径也能正确取名', () => {
    const map = buildRenameMap('笔记/旧标题.md', '归档/新标题.md');
    expect(map.fromName).toBe('旧标题');
    expect(map.toName).toBe('新标题');
  });
});

describe('rewriteReferences 双链', () => {
  it('更新 `[[A]]`', () => {
    const edit = rewriteReferences('x.md', '参见 [[旧标题]]。\n', MAP);
    expect(edit?.after).toBe('参见 [[新标题]]。\n');
    expect(edit?.count).toBe(1);
  });

  it('更新 `[[A|x]]` 并保留显示文字', () => {
    const edit = rewriteReferences('x.md', '[[旧标题|显示文字]]\n', MAP);
    expect(edit?.after).toBe('[[新标题|显示文字]]\n');
  });

  it('更新 `[[A#h]]` 并保留锚点', () => {
    const edit = rewriteReferences('x.md', '[[旧标题#小节]]\n', MAP);
    expect(edit?.after).toBe('[[新标题#小节]]\n');
  });

  it('更新 `![[A]]` 嵌入', () => {
    const edit = rewriteReferences('x.md', '![[旧标题]]\n', MAP);
    expect(edit?.after).toBe('![[新标题]]\n');
  });

  it('更新 `[[A#h|x]]` 全组合', () => {
    const edit = rewriteReferences('x.md', '![[旧标题#h|别名]]\n', MAP);
    expect(edit?.after).toBe('![[新标题#h|别名]]\n');
  });

  it('同一文件多处引用全部更新', () => {
    const edit = rewriteReferences('x.md', '[[旧标题]] 与 [[旧标题|b]] 与 ![[旧标题]]\n', MAP);
    expect(edit?.after).toBe('[[新标题]] 与 [[新标题|b]] 与 ![[新标题]]\n');
    expect(edit?.count).toBe(3);
  });
});

describe('rewriteReferences Markdown 链接', () => {
  it('更新 `[x](A.md)`', () => {
    const edit = rewriteReferences('x.md', '[链接](旧标题.md)\n', MAP);
    expect(edit?.after).toBe('[链接](新标题.md)\n');
  });

  it('更新 `![x](A.md)` 并保留 title', () => {
    const edit = rewriteReferences('x.md', '![图](旧标题.md "标题")\n', MAP);
    expect(edit?.after).toBe('![图](新标题.md "标题")\n');
  });

  it('保留 URL 锚点', () => {
    const edit = rewriteReferences('x.md', '[x](旧标题.md#小节)\n', MAP);
    expect(edit?.after).toBe('[x](新标题.md#小节)\n');
  });
});

describe('不能改的情况', () => {
  it('代码块里的字面量不动', () => {
    const content = '```\n[[旧标题]]\n```\n';
    expect(rewriteReferences('x.md', content, MAP)).toBeNull();
  });

  it('行内代码里的字面量不动', () => {
    expect(rewriteReferences('x.md', '用 `[[旧标题]]` 表示双链\n', MAP)).toBeNull();
  });

  it('正文里恰好出现的同名文字不动', () => {
    expect(rewriteReferences('x.md', '这是一篇叫旧标题的笔记。\n', MAP)).toBeNull();
  });

  it('指向其它文件的引用不动', () => {
    expect(rewriteReferences('x.md', '[[别的笔记]] 与 [x](别的.md)\n', MAP)).toBeNull();
  });

  it('前缀相同的文件名不误伤', () => {
    // `旧标题2` 不该被 `旧标题` 的规则命中。
    expect(rewriteReferences('x.md', '[[旧标题2]]\n', MAP)).toBeNull();
  });

  it('没有引用时返回 null', () => {
    expect(rewriteReferences('x.md', '纯文本，没有链接。\n', MAP)).toBeNull();
  });
});

describe('路径与扩展名变体', () => {
  it('引用带目录时按路径替换', () => {
    const map = buildRenameMap('笔记/旧标题.md', '笔记/新标题.md');
    const edit = rewriteReferences('x.md', '[[笔记/旧标题]]\n', map);
    expect(edit?.after).toBe('[[笔记/新标题]]\n');
  });

  it('原引用带 .md 时新引用也带 .md', () => {
    const edit = rewriteReferences('x.md', '[[旧标题.md]]\n', MAP);
    expect(edit?.after).toBe('[[新标题.md]]\n');
  });

  it('原引用不带扩展名时新引用也不带', () => {
    const edit = rewriteReferences('x.md', '[[旧标题]]\n', MAP);
    expect(edit?.after).toBe('[[新标题]]\n');
  });

  it('跨目录移动时保留目录结构', () => {
    const map = buildRenameMap('旧标题.md', '归档/新标题.md');
    const edit = rewriteReferences('x.md', '[[旧标题]]\n', map);
    // 只写文件名时，新值也只写文件名（不带目录）。
    expect(edit?.after).toBe('[[新标题]]\n');
  });
});

describe('collectReferenceEdits', () => {
  it('只返回有改动的文件', () => {
    const edits = collectReferenceEdits(
      [
        { path: 'a.md', content: '[[旧标题]]\n' },
        { path: 'b.md', content: '无引用\n' },
        { path: 'c.md', content: '[x](旧标题.md)\n' },
      ],
      MAP,
    );
    expect(edits.map((edit) => edit.path)).toEqual(['a.md', 'c.md']);
  });

  it('跳过被重命名的文件本身', () => {
    const edits = collectReferenceEdits([{ path: '旧标题.md', content: '[[旧标题]]\n' }], MAP);
    expect(edits).toEqual([]);
  });

  it('changes 里带行号，供变更清单展示', () => {
    const edits = collectReferenceEdits(
      [{ path: 'a.md', content: '第一行\n第二行 [[旧标题]]\n' }],
      MAP,
    );
    expect(edits[0]?.changes[0]?.line).toBe(2);
    expect(edits[0]?.changes[0]?.from).toBe('[[旧标题]]');
    expect(edits[0]?.changes[0]?.to).toBe('[[新标题]]');
  });

  it('前后文本完整，可直接落盘', () => {
    const before = '# 目录\n\n- [[旧标题]]\n- 其它\n';
    const edits = collectReferenceEdits([{ path: 'a.md', content: before }], MAP);
    expect(edits[0]?.before).toBe(before);
    expect(edits[0]?.after).toBe('# 目录\n\n- [[新标题]]\n- 其它\n');
  });
});
