/**
 * 用**真实用户文件**验证 `.tnote` 迁移（IMP-03 回归）。
 *
 * 已有的 `tnote-convert.test.ts` 是「人造节点逐类断言」，它保证每类节点
 * 转得对。但真实文件里会有造样本时想不到的组合：旧版历史遗留的空段落、
 * 只出现一次的表格形态、被删了一半的列表。
 *
 * 所以这里额外跑一遍真实文件——**只读，不写任何东西**，并且：
 * - 文件不存在时跳过（CI 与别人的机器上没有这些文件）；
 * - 断言「能完整转完、不抛异常、产出非空」，而不是逐字匹配
 *   （用户笔记会改，逐字断言只会变成维护负担）。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { renderTnote } from '../src/tnote/blocks';
import { parseTnote } from '../src/tnote/parse';

/** 真实文件所在目录（本机旧版笔记的落点）。 */
const DIR = path.join(process.env.HOME ?? '', 'Desktop', 'others');

/** 旧版把 `editor.getJSON()` 直接 stringify 写盘，扩展名是 `.tnote`。 */
const FILES = [
  'todos.tnote',
  '周工作.tnote',
  '私有化业务系统.tnote',
  '私有部署技术.tnote',
  '文档202610261056530.tnote',
  'patsnap-poc.tnote',
  'patsnap-private-search.tnote',
];

describe('真实 .tnote 文件', () => {
  for (const name of FILES) {
    const file = path.join(DIR, name);
    const present = existsSync(file);

    it(`${name}${present ? '' : '（本机没有此文件，跳过）'}`, () => {
      if (!present) {
        // 跳过而不是失败：这些是私人笔记，不该成为 CI 的前置条件。
        return;
      }

      const raw = readFileSync(file, 'utf8');
      // `parseTnote` 返回 `{ doc, warnings }` 包装（不是裸文档）。
      const { doc, warnings } = parseTnote(raw);
      expect(doc.type).toBe('doc');

      const { markdown } = renderTnote(doc);
      /*
        空文档是**合法**的：旧版允许存一个只有空段落的笔记
        （真实样本 `patsnap-private-search.tnote` 就是 47 字节的
        `{"type":"doc","content":[{"type":"paragraph"}]}`）。

        所以这里不能断言「产出非空」——要断言的是「源文档有内容时，
        转换结果才有内容」，也就是两者一致。
      */
      /*
        判据是「源文档里有**非空段落**」而不是「有块」：真实样本里有一篇
        content 恰好是 `[{type:'paragraph'}]`（一个空段落），块数 1 但
        渲染结果为空——这是旧版合法的空笔记，不是转换失败。
      */
      const hasText = doc.content.some(
        (node) =>
          (node.type === 'text' && (node.text ?? '') !== '') ||
          (Array.isArray(node.content) && node.content.length > 0),
      );
      if (hasText) expect(markdown.length).toBeGreaterThan(0);
      // JSON 结构漏进 Markdown 说明解析失败后走了兜底。
      expect(markdown).not.toContain('"type":"doc"');

      // 跑 `vitest --reporter=verbose` 能看到规模，迁移时这个数字比「通过」有用。
      const warn = warnings.length > 0 ? ` · 警告 ${warnings.length}` : '';
      console.log(`   ${name}: ${markdown.length} 字符${warn}`);
    });
  }
});
