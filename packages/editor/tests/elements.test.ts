/**
 * ED-07：公式 / 脚注 / 折叠块 / 表格 / 任务列表 / 图片的往返与落盘位置。
 *
 * 两类断言：
 * 1. 不编辑就保存，逐字节不变（保真管线的底线，这批新节点也不能破例）；
 * 2. 编辑或插入后，只有那一块变，且新块落在编辑器里的位置而不是文件末尾。
 */

import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';

import { buildFoldableCallout, parseFoldableCallout, unescapeCalloutHead } from '../src/callout';
import { docFromMarkdown } from '../src/doc-builder';
import { createEditorExtensions } from '../src/extensions';
import { stringifyMarkdown } from '../src/markdown';
import type { TiptapDoc, TiptapNode } from '../src/mapping-types';
import { EditorSession } from '../src/session';

const schema = getSchema(createEditorExtensions());

const text = (value: string): TiptapNode => ({ type: 'text', text: value });
const para = (value: string): TiptapNode => ({ type: 'paragraph', content: [text(value)] });

/** 像编辑器一样「改一处再保存」：返回新文档 JSON。 */
function withDoc(session: EditorSession, content: TiptapNode[]): string {
  session.replaceDoc({ type: 'doc', content } as TiptapDoc);
  return session.save();
}

describe('不编辑就保存：逐字节不变', () => {
  const samples: Record<string, string> = {
    行内公式: '行内 $E=mc^2$ 结尾\n',
    块级公式: '前言\n\n$$\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\n$$\n\n尾段\n',
    脚注: '正文[^1]，另一处[^Note]\n\n[^1]: 脚注内容\n\n[^Note]: 大小写标签\n',
    折叠收起: '> [!tip]- 折叠标题\n> 内容一行\n',
    折叠展开: '> [!warning]+ 默认展开\n>\n> 第一段\n>\n> 第二段\n',
    表格: '| a | b |\n|:--|--:|\n| 1 | 2 |\n',
    任务列表: '- [ ] 待办\n- [x] 完成\n',
    图片宽度: '文字 ![图|200](附件/a.png|200) 文字\n',
    美元符号: '价格 $5 和 $10 元\n',
  };

  for (const [name, markdown] of Object.entries(samples)) {
    it(name, () => {
      expect(new EditorSession(markdown).save()).toBe(markdown);
    });
  }
});

describe('表格单元格只容纳一个段落', () => {
  const cellWith = (child: TiptapNode): TiptapDoc => ({
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [child] }] }],
      },
    ],
  });

  it('段落可以', () => {
    expect(() => schema.nodeFromJSON(cellWith(para('x'))).check()).not.toThrow();
  });

  it.each([
    ['任务列表', { type: 'taskList', content: [{ type: 'taskItem', content: [para('x')] }] }],
    ['公式块', { type: 'blockMath', attrs: { latex: 'x' } }],
    ['引用', { type: 'blockquote', content: [para('x')] }],
  ])('%s 不可以（GFM 单元格放不下，保存会丢）', (_name, node) => {
    expect(() => schema.nodeFromJSON(cellWith(node as TiptapNode)).check()).toThrow();
  });
});

describe('映射结果符合 schema（全部能被编辑器接受）', () => {
  it('折叠提示块变成 details，类型与折叠符存在 summary 上', () => {
    const doc = docFromMarkdown('> [!warning]+ 小心\n> 内容\n');
    const details = doc.content[0]!;
    expect(details.type).toBe('details');
    const summary = details.content![0]!;
    expect(summary.attrs).toEqual({ calloutType: 'warning', fold: '+' });
    expect(summary.content).toEqual([text('小心')]);
    schema.nodeFromJSON(doc).check();
  });

  it('不带折叠符的提示块仍是引用，不凭空多出折叠能力', () => {
    expect(docFromMarkdown('> [!note] 普通提示\n> 内容\n').content[0]!.type).toBe('blockquote');
  });

  it('折叠标题里的公式不违反 summary 的纯文本规则', () => {
    const doc = docFromMarkdown('> [!tip]- 标题 $x$ 里\n> 内容\n');
    schema.nodeFromJSON(doc).check();
  });
});

describe('编辑后只动改过的块', () => {
  it('改公式只改公式那一块', () => {
    const md = '前言\n\n$$\na+b\n$$\n\n尾段\n';
    const session = new EditorSession(md);
    const [a, , c] = session.getDoc().content;
    const out = withDoc(session, [a!, { type: 'blockMath', attrs: { latex: 'a+b+c' } }, c!]);
    expect(out).toBe('前言\n\n$$\na+b+c\n$$\n\n尾段\n');
  });

  it('改折叠块里的正文，类型与折叠符保持不变', () => {
    const md = '前言\n\n> [!warning]+ 标题\n> 旧内容\n\n尾段\n';
    const session = new EditorSession(md);
    const [a, details, c] = session.getDoc().content;
    const edited: TiptapNode = {
      ...details!,
      content: [details!.content![0]!, { type: 'detailsContent', content: [para('新内容')] }],
    };
    const out = withDoc(session, [a!, edited, c!]);
    expect(out).toBe('前言\n\n> [!warning]+ 标题\n> 新内容\n\n尾段\n');
  });

  it('只切换展开/收起（open）不算修改', () => {
    const md = '> [!tip]- 标题\n> 内容\n';
    const session = new EditorSession(md);
    const [details] = session.getDoc().content;
    withDoc(session, [{ ...details!, attrs: { open: true } }]);
    expect(session.isDirty()).toBe(false);
    expect(session.save()).toBe(md);
  });

  it('缩放图片：宽度写进 `|宽度`，其余原文不动', () => {
    const md = '前言\n\n![图](附件/a.png)\n\n尾段\n';
    const session = new EditorSession(md);
    const [a, imgPara, c] = session.getDoc().content;
    const image = {
      ...imgPara!.content![0]!,
      attrs: { ...imgPara!.content![0]!.attrs, width: 320 },
    };
    const out = withDoc(session, [a!, { type: 'paragraph', content: [image] }, c!]);
    expect(out).toBe('前言\n\n![图](附件/a.png|320)\n\n尾段\n');
  });

  it('改正文里的公式不会误伤同段的 `$` 价格', () => {
    const md = '价格 $5，公式 $x$ 结尾\n';
    const session = new EditorSession(md);
    const [p] = session.getDoc().content;
    const out = withDoc(session, [
      { ...p!, content: [...p!.content!.slice(0, -1), text(' 结尾！')] },
    ]);
    expect(out).toContain('价格 $5');
    expect(out).not.toContain('\\$');
  });
});

describe('新插入的块落在编辑器里的位置，而不是文件末尾', () => {
  const md = '甲\n\n乙\n\n丙\n';

  it('插在中间', () => {
    const session = new EditorSession(md);
    const [a, b, c] = session.getDoc().content;
    expect(withDoc(session, [a!, { type: 'blockMath', attrs: { latex: 'x' } }, b!, c!])).toBe(
      '甲\n\n$$\nx\n$$\n\n乙\n\n丙\n',
    );
  });

  it('插在最前面', () => {
    const session = new EditorSession(md);
    const [a, b, c] = session.getDoc().content;
    expect(withDoc(session, [para('新'), a!, b!, c!])).toBe('新\n\n甲\n\n乙\n\n丙\n');
  });

  it('插在最后，文件结尾的换行保持原样', () => {
    // 旧的 `appended` 路径会把文件结尾的换行吞掉；按位置插入则让它留在最后。
    const session = new EditorSession(md);
    const [a, b, c] = session.getDoc().content;
    expect(withDoc(session, [a!, b!, c!, para('新')])).toBe('甲\n\n乙\n\n丙\n\n新\n');
  });

  it('原文没有结尾换行时，插在最后也不凭空加一个', () => {
    const session = new EditorSession('甲\n\n乙');
    const [a, b] = session.getDoc().content;
    expect(withDoc(session, [a!, b!, para('新')])).toBe('甲\n\n乙\n\n新');
  });

  it('连续插入两块，顺序不乱', () => {
    const session = new EditorSession(md);
    const [a, b, c] = session.getDoc().content;
    expect(withDoc(session, [a!, para('新1'), para('新2'), b!, c!])).toBe(
      '甲\n\n新1\n\n新2\n\n乙\n\n丙\n',
    );
  });

  it('有 frontmatter 时，插在最前面也要在 frontmatter 之后', () => {
    const session = new EditorSession('---\ntitle: x\n---\n\n甲\n');
    const [a] = session.getDoc().content;
    const out = withDoc(session, [para('新'), a!]);
    expect(out.startsWith('---\ntitle: x\n---\n')).toBe(true);
    expect(out.indexOf('新')).toBeLessThan(out.indexOf('甲'));
  });

  it('CRLF 文档里插入的块也用 CRLF', () => {
    const session = new EditorSession('甲\r\n\r\n乙\r\n');
    const [a, b] = session.getDoc().content;
    const out = withDoc(session, [a!, para('新'), b!]);
    expect(out).toBe('甲\r\n\r\n新\r\n\r\n乙\r\n');
  });
});

describe('提示块转义', () => {
  it('stringifyMarkdown 不把 `[!tip]` 转义坏', () => {
    expect(stringifyMarkdown('> [!tip]- 标题\n> 内容')).toBe('> [!tip]- 标题\n> 内容');
  });

  it('只还原引用块行首的转义，别处的 `\\[` 不动', () => {
    expect(unescapeCalloutHead('> \\[!tip]- a\n\n正文 \\[!x] 保留')).toBe(
      '> [!tip]- a\n\n正文 \\[!x] 保留',
    );
  });
});

describe('callout 解析/拼装', () => {
  it('解析出类型、折叠符、标题和余下内容', () => {
    const root = stringifyMarkdown('> [!Tip]- 标题\n> 内容\n>\n> 第二段');
    expect(root).toContain('[!Tip]-');
    const doc = docFromMarkdown(root);
    const summary = doc.content[0]!.content![0]!;
    expect(summary.attrs).toEqual({ calloutType: 'Tip', fold: '-' });
  });

  it('没有标题文字也能解析', () => {
    const doc = docFromMarkdown('> [!note]-\n> 内容\n');
    expect(doc.content[0]!.type).toBe('details');
  });

  it('parseFoldableCallout 对普通引用返回 null', () => {
    expect(
      parseFoldableCallout({
        type: 'blockquote',
        children: [{ type: 'paragraph', children: [{ type: 'text', value: '普通引用' }] }],
      }),
    ).toBeNull();
  });

  it('buildFoldableCallout 去掉末尾空段落，不产生多余的 `>` 行', () => {
    const node = buildFoldableCallout({
      calloutType: 'tip',
      fold: '-',
      title: [{ type: 'text', value: '标题' }],
      content: [
        { type: 'paragraph', children: [{ type: 'text', value: '内容' }] },
        { type: 'paragraph', children: [] },
      ],
    });
    expect(node.children).toHaveLength(1);
  });
});
