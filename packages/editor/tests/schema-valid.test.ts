/**
 * 映射产物必须符合编辑器 schema（ED-07）。
 *
 * 这条测试守住的是一类**静默的数据丢失**：`mdastToTiptap` 产出的节点只要有一个
 * 不在 schema 里（比如 `tableHeader`、`taskItem`），Tiptap 就会放弃整篇内容、
 * 打开一个空编辑器；用户在空编辑器里敲一个字再保存，磁盘上的原文就被覆盖了。
 * 以前没有任何测试把「映射层」和「真实 schema」放在一起比，所以这类缺口发现不了。
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';

import { docFromMarkdown } from '../src/doc-builder';
import { createEditorExtensions } from '../src/extensions';

const FIXTURE_DIR = path.join(__dirname, '../../../eval/markdown-fixtures');
const schema = getSchema(createEditorExtensions());

function validate(markdown: string): string | null {
  try {
    schema.nodeFromJSON(docFromMarkdown(markdown)).check();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

describe('fixture 映射后全部符合 schema', () => {
  const names = readdirSync(FIXTURE_DIR)
    .filter((name) => name.endsWith('.md'))
    .sort();

  for (const name of names) {
    it(name, () => {
      expect(validate(readFileSync(path.join(FIXTURE_DIR, name), 'utf8'))).toBeNull();
    });
  }
});

describe('常见元素映射后符合 schema', () => {
  const cases: Record<string, string> = {
    表格: '前言\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n尾段\n',
    任务列表: '- [ ] 待办\n- [x] 完成\n',
    嵌套任务列表: '- [ ] 父\n  - [x] 子\n',
    行内图片: '文字 ![图](a.png|200) 文字\n',
    独占一行的图片: '![图](a.png)\n',
    行内公式: '行内 $E=mc^2$ 结尾\n',
    块级公式: '$$\n\\sum_{i=1}^n i\n$$\n',
    脚注: '正文[^1]\n\n[^1]: 脚注内容\n',
    多段脚注: '正文[^a]\n\n[^a]: 第一段\n\n    第二段\n',
    折叠提示: '> [!tip]- 折叠\n> 内容\n',
    默认展开的折叠提示: '> [!note]+ 展开\n>\n> 第一段\n>\n> 第二段\n',
    引用里的公式: '> 公式 $x$ 在引用里\n',
    列表里的公式: '- 项 $x$\n',
    表格里的公式: '| a |\n|---|\n| $x$ |\n',
  };

  for (const [name, markdown] of Object.entries(cases)) {
    it(name, () => {
      expect(validate(markdown)).toBeNull();
    });
  }
});
