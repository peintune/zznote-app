/**
 * 导入器注册表与目标适配器（IMP-01）。
 *
 * 拆出来的原因：`framework.test.ts` 超过 400 行上限，而「谁是导入器」
 * 与「安全规则、扫描逻辑」是两类关注点。
 *
 * 注册表是模块级状态，每个用例结尾都 `resetRegistry()`——
 * 否则用例之间的注册残留会让「应该注册了几个」这类断言随机失败。
 */

import { describe, expect, it } from 'vitest';

import {
  createTargetFs,
  getImporter,
  listImporters,
  registerImporter,
  resetRegistry,
} from '../src/engine';
import { registerBuiltinImporters } from '../src/index';
import { markdownImporter } from '../src/markdown-importer';

describe('注册表', () => {
  it('注册后可取出与列出', () => {
    resetRegistry();
    registerImporter(markdownImporter);

    expect(getImporter('markdown')?.id).toBe('markdown');
    expect(listImporters().map((item) => item.id)).toEqual(['markdown']);

    // 清理，避免影响其它测试（注册表是模块级状态）。
    resetRegistry();
  });

  it('重复 id 直接报错', () => {
    resetRegistry();
    registerImporter(markdownImporter);
    expect(() => registerImporter(markdownImporter)).toThrow(/重复/);
    resetRegistry();
  });

  it('未注册的 id 返回 undefined', () => {
    resetRegistry();
    expect(getImporter('不存在')).toBeUndefined();
  });

  it('registerBuiltinImporters 注册全部九个且幂等', () => {
    resetRegistry();
    registerBuiltinImporters();
    expect(
      listImporters()
        .map((item) => item.id)
        .sort(),
    ).toEqual(['docx', 'enex', 'html', 'markdown', 'notion', 'obsidian', 'pdf', 'tnote', 'yuque']);
    // 再调一次会因重复 id 抛错——这正是「注册只该发生一次」的保护。
    expect(() => registerBuiltinImporters()).toThrow(/重复/);
    resetRegistry();
  });
});

describe('createTargetFs', () => {
  it('exists 在目录不存在时返回 false（不抛 ENOENT）', async () => {
    const writes: string[] = [];
    const target = createTargetFs({
      async write(relPath) {
        writes.push(relPath);
        return {};
      },
      async writeBinary() {
        /* noop */
      },
      async list() {
        // 模拟真实 Vault：目录不存在时抛 ENOENT。
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
    });

    // 这是 IMP-01 抓到过的真 bug：首次导入时目标目录还不存在。
    await expect(target.exists('导入/x/a.md')).resolves.toBe(false);
  });

  it('writeText 走 force 写入（导入自己管冲突）', async () => {
    // 用数组收集而不是 let + null 收窄：TS 在回调里无法推断赋值发生，
    // 会把变量收窄成 `never`。
    const captured: { relPath: string; force?: boolean }[] = [];
    const target = createTargetFs({
      async write(relPath, _content, options) {
        captured.push({ relPath, force: options?.force });
        return {};
      },
      async writeBinary() {
        /* noop */
      },
      async list() {
        return [];
      },
    });

    await target.writeText('a.md', '# x');
    expect(captured[0]?.force).toBe(true);
  });
});
