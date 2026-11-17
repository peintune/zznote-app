/**
 * 问笔记的范围（AI-12）：界面范围 → 检索范围的翻译，与 IPC 契约。
 *
 * 检索层本身的范围行为在 `packages/index/tests/scope.test.ts` 与
 * `packages/retrieval/tests/deep-scope.test.ts`，这里只测「翻译」这一层。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DOCUMENT_KINDS, VaultIndexer } from '@zznote/index';
import { IpcContracts } from '@zznote/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { snippetFrom, toSearchScope } from '../src/main/ask-service';

describe('toSearchScope', () => {
  it('不传范围：默认只在文档类里找（这是笔记问答的默认，不是可选项）', () => {
    expect(toSearchScope(undefined)).toEqual({ kinds: DOCUMENT_KINDS });
    expect(toSearchScope({})).toEqual({ kinds: DOCUMENT_KINDS });
  });

  it('includeCode 为真时放开类型限制', () => {
    expect(toSearchScope({ includeCode: true })).toEqual({});
  });

  it('includeCode 为 false 与缺省等价', () => {
    expect(toSearchScope({ includeCode: false })).toEqual({ kinds: DOCUMENT_KINDS });
  });

  it('单文件与文件夹原样带上，并保留文档类限制', () => {
    expect(toSearchScope({ file: '笔记/甲.md' })).toEqual({
      kinds: DOCUMENT_KINDS,
      file: '笔记/甲.md',
    });
    expect(toSearchScope({ folder: '工作' })).toEqual({ kinds: DOCUMENT_KINDS, folder: '工作' });
  });

  it('文件夹结尾的斜杠被去掉（否则 inScope 会匹配成「工作//」）', () => {
    expect(toSearchScope({ folder: '工作/' }).folder).toBe('工作');
    expect(toSearchScope({ folder: '工作///' }).folder).toBe('工作');
  });

  it('空文件夹与空文件不产生范围字段（空串表示不限制，而不是「库里不存在的路径」）', () => {
    expect(toSearchScope({ folder: '' })).toEqual({ kinds: DOCUMENT_KINDS });
    expect(toSearchScope({ file: '' })).toEqual({ kinds: DOCUMENT_KINDS });
  });
});

describe('ai.ask 入参契约：scope', () => {
  const input = IpcContracts['ai.ask'].input;
  const ok = (scope: unknown): boolean => input.safeParse({ question: '问', scope }).success;

  it('合法范围通过', () => {
    expect(ok({})).toBe(true);
    expect(ok({ file: '笔记/甲.md' })).toBe(true);
    expect(ok({ folder: '工作/项目' })).toBe(true);
    expect(ok({ folder: '' })).toBe(true);
    expect(ok({ includeCode: true })).toBe(true);
  });

  it('拒绝穿越、绝对路径与反斜杠（它们不可能匹配到索引里的任何路径）', () => {
    expect(ok({ file: '../外面.md' })).toBe(false);
    expect(ok({ folder: '工作/../../etc' })).toBe(false);
    expect(ok({ file: '/etc/passwd' })).toBe(false);
    expect(ok({ folder: '/工作' })).toBe(false);
    expect(ok({ folder: '工作\\项目' })).toBe(false);
  });

  it('`..` 只在作为完整路径段时才拒绝：「v1..2.md」是合法文件名', () => {
    expect(ok({ file: '笔记/v1..2.md' })).toBe(true);
  });

  it('file 不能为空串；拒绝多余字段与超长路径', () => {
    expect(ok({ file: '' })).toBe(false);
    expect(ok({ kinds: ['code'] })).toBe(false);
    expect(ok({ folder: 'a'.repeat(4097) })).toBe(false);
  });

  it('不传 scope 仍然合法（旧调用方）', () => {
    expect(input.safeParse({ question: '问' }).success).toBe(true);
  });
});

describe('没配 AI 的只检索路径也带范围', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('QuickRetriever + 范围：只问一篇时，别的笔记与代码都不出现', async () => {
    const { QuickRetriever } = await import('@zznote/retrieval');
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-quick-scope-'));
    roots.push(root);
    const notes: Record<string, string> = {
      '笔记/甲.md': '# 甲\n\n签名证书放在密钥库里。\n',
      '笔记/乙.md': '# 乙\n\n签名证书每年续期。\n',
      'src/a.ts': 'const 签名证书 = 1;\n',
    };
    for (const [rel, content] of Object.entries(notes)) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), content, 'utf8');
    }
    const indexer = new VaultIndexer({ vaultRoot: root });
    await indexer.reindexAll();

    const retriever = new QuickRetriever(indexer);
    const everything = await retriever.retrieve('签名证书');
    expect(everything.map((hit) => hit.path)).toContain('src/a.ts');

    const onlyOne = await retriever.retrieve('签名证书', {
      scope: toSearchScope({ file: '笔记/甲.md' }),
    });
    expect(onlyOne.map((hit) => hit.path)).toEqual(['笔记/甲.md']);

    const docs = await retriever.retrieve('签名证书', { scope: toSearchScope(undefined) });
    expect(docs.map((hit) => hit.path).sort()).toEqual(['笔记/乙.md', '笔记/甲.md'].sort());
    indexer.close();
  });
});

describe('snippetFrom（片段取自索引里的正文，不读磁盘）', () => {
  it('短文本原样返回', () => {
    expect(snippetFrom('  很短的一段  ', ['短'])).toBe('很短的一段');
  });

  it('长文本围绕第一个命中词截取，前面留一点上下文并加省略号', () => {
    const text = `${'开头铺垫。'.repeat(100)}关键证书放在密钥库里。${'结尾补充。'.repeat(100)}`;
    const out = snippetFrom(text, ['证书']);
    expect(out.startsWith('…')).toBe(true);
    expect(out).toContain('关键证书放在密钥库里');
    expect(out.length).toBeLessThanOrEqual(400 + 2);
  });

  it('没有命中词时从开头截，不加省略号', () => {
    const text = '开头'.repeat(300);
    const out = snippetFrom(text, ['不存在']);
    expect(out.startsWith('…')).toBe(false);
    expect(out.length).toBeLessThanOrEqual(400);
  });

  it('文本开头就是命中词、另一个词在很后面：取开头那个', () => {
    // 旧实现用 `index > 0` 判断命中，下标 0 的命中被当成「没找到」，
    // 于是只剩后面那个词，片段跳到文本深处，丢掉了开头最相关的位置。
    // （单独一个词命中在下标 0 时两种实现结果相同——都从 0 开始截——所以必须再放一个靠后的词才分得出来。）
    const text = `证书在最开头${'填充内容。'.repeat(200)}密钥在很后面`;
    const out = snippetFrom(text, ['密钥', '证书']);
    expect(out.startsWith('证书在最开头')).toBe(true);
    expect(out.startsWith('…')).toBe(false);
  });

  it('多个词取文本里最靠前的那个，而不是列表里排第一的', () => {
    // 查询词列表是 ['后面的词', '前面的词']，但文本里「前面的词」出现得更早。
    const text = `${'铺垫。'.repeat(150)}前面的词在这里${'中间内容。'.repeat(150)}后面的词在这里`;
    const out = snippetFrom(text, ['后面的词', '前面的词']);
    expect(out).toContain('前面的词在这里');
    expect(out).not.toContain('后面的词在这里');
  });
});
