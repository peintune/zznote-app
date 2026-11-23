/**
 * 文件类型图标映射（UI-04）。
 *
 * 办公文件按应用区分，通用格式按内容分类。
 */

import { describe, expect, it } from 'vitest';

import { extensionOf, fileVisual } from '../src/renderer/lib/file-types';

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

  it.each([
    { icon: 'file-word', files: ['报告.doc', '收据.DOCX', '模板.dotx', '宏.docm'] },
    { icon: 'file-excel', files: ['预算.xls', '报表.XLSX', '模板.xltx', '宏.xlsm'] },
    { icon: 'file-powerpoint', files: ['演示.ppt', '汇报.PPTX', '模板.potx', '放映.ppsx'] },
    { icon: 'file-pages', files: ['方案.pages'] },
    { icon: 'file-numbers', files: ['预算.numbers'] },
    { icon: 'file-keynote', files: ['汇报.key'] },
  ])('使用 $icon 标识应用格式', ({ icon, files }) => {
    for (const filename of files) expect(fileVisual(`目录/${filename}`).icon).toBe(icon);
  });

  it('PDF 和通用格式用各自的内容图标', () => {
    const files = [
      '报告.pdf',
      '数据.csv',
      '文档.odt',
      '演示.odp',
      '照片.png',
      '曲目.mp3',
      '影片.mp4',
      '备份.zip',
    ];
    const icons = files.map((filename) => fileVisual(filename).icon);
    expect(new Set(icons).size).toBe(files.length);
    expect(fileVisual('数据.csv').icon).toBe('file-sheet');
    expect(fileVisual('演示.odp').icon).toBe('file-slide');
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
