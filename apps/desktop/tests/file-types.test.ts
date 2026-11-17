/**
 * 文件类型图标映射（UI-04）。
 *
 * 用户反馈「不同类型的文件需要不同颜色的不同 icon」——这个映射一旦错，
 * 界面上就是「.ts 和 .py 长得一样」，肉眼很难在大量文件里发现，
 * 所以用测试守住「同族不同色、未知有兜底」这两条。
 */

import { describe, expect, it } from 'vitest';

import { extensionOf, fileVisual, FILE_KIND_BY_EXT } from '../src/renderer/lib/file-types';

describe('扩展名解析', () => {
  it('取最后一个点之后的部分并转小写', () => {
    expect(extensionOf('a.md')).toBe('.md');
    expect(extensionOf('a.MD')).toBe('.md');
    expect(extensionOf('a.tar.gz')).toBe('.gz');
    expect(extensionOf('dir/sub/A.PNG')).toBe('.png');
  });

  it('隐藏文件与无扩展名返回空串', () => {
    expect(extensionOf('.gitignore')).toBe('');
    expect(extensionOf('README')).toBe('');
    expect(extensionOf('dir/.env')).toBe('');
  });
});

describe('文件类型视觉', () => {
  it('Markdown 用 brand 色，是应用主角', () => {
    expect(fileVisual('note.md').colorVar).toBe('--zz-file-markdown');
    expect(fileVisual('a.markdown').kind).toBe('markdown');
  });

  it('同族不同类型拿到不同颜色（不是「一片蓝」）', () => {
    // 表格绿、文档蓝、幻灯片橙，三者必须互不相同
    const colors = [
      fileVisual('a.xlsx').colorVar,
      fileVisual('a.docx').colorVar,
      fileVisual('a.pptx').colorVar,
    ];
    expect(new Set(colors).size).toBe(3);
  });

  it('代码类归一到一个类型（ts/py/go 同色同图标）', () => {
    const a = fileVisual('a.ts');
    const b = fileVisual('a.py');
    expect(a.kind).toBe('code');
    expect(b.kind).toBe('code');
    expect(a.icon).toBe(b.icon);
    expect(a.colorVar).toBe(b.colorVar);
  });

  it('每种类型都有独立的图标（形状是主信息，色弱也能分辨）', () => {
    /*
      按扩展名遍历全部映射，收集「kind → 图标」：
      - 同一个 kind 内的所有扩展名必须拿到同一个图标（.ts 与 .py 一致）；
      - 不同 kind 的图标不能重复，否则形状就不带信息了。
    */
    const iconByKind = new Map<string, string>();
    for (const [ext, kind] of Object.entries(FILE_KIND_BY_EXT)) {
      const icon = fileVisual(`file${ext}`).icon;
      const existing = iconByKind.get(kind);
      if (existing) expect(icon).toBe(existing);
      else iconByKind.set(kind, icon);
    }

    const kinds = new Set(Object.values(FILE_KIND_BY_EXT));
    expect(iconByKind.size).toBe(kinds.size);
    // 图标两两不同
    expect(new Set(iconByKind.values()).size).toBe(iconByKind.size);
  });

  it('未知扩展名有兜底，不返回 undefined', () => {
    const visual = fileVisual('a.unknownext');
    expect(visual.kind).toBe('plain');
    expect(visual.icon).toBeTruthy();
    expect(visual.colorVar).toBe('--zz-file-plain');
  });

  it('大小写不敏感', () => {
    expect(fileVisual('A.PNG').kind).toBe('image');
    expect(fileVisual('B.XLSX').kind).toBe('sheet');
  });
});
