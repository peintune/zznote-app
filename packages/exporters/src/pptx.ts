import PptxGenJS from 'pptxgenjs';
import { parseForExport } from './parse';

type Node = {
  type: string;
  value?: string;
  children?: Node[];
  url?: string;
  alt?: string | null;
};

function plainText(node: Node): string {
  if (node.type === 'html' || node.type === 'yaml' || node.type === 'definition') return '';
  if (node.type === 'break') return '\n';
  if (node.type === 'image') return node.alt ?? '';
  const separator =
    node.type === 'tableRow'
      ? '  |  '
      : ['table', 'list', 'listItem', 'blockquote'].includes(node.type)
        ? '\n'
        : '';
  const text = node.value ?? node.children?.map(plainText).join(separator) ?? '';
  if (node.type === 'link' && node.url && node.url !== text) return `${text} · ${node.url}`;
  return text;
}

function wrap(text: string, columns: number): string[] {
  const lines: string[] = [];
  let line = '';
  let width = 0;
  for (const char of text) {
    const weight = /^[\x20-\x7e]$/.test(char) ? 1 : 2;
    if (char === '\n' || width + weight > columns) {
      if (line.trim()) lines.push(line.trim());
      line = '';
      width = 0;
    }
    if (char === '\n') continue;
    line += char;
    width += weight;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

export async function markdownToPptx(title: string, markdown: string): Promise<Uint8Array> {
  const deck = new PptxGenJS();
  deck.layout = 'LAYOUT_WIDE';
  deck.title = title;
  deck.author = '知周';
  const fontFace = 'Microsoft YaHei';
  const cover = deck.addSlide();
  cover.background = { color: '173B39' };
  cover.addText(title, {
    x: 1.05,
    y: 2.2,
    w: 11.2,
    h: 2.65,
    margin: 0,
    fontFace,
    fontSize: 42,
    bold: true,
    color: 'F4F7F3',
    fit: 'shrink',
  });

  let heading = title;
  let lines: string[] = [];
  function flush() {
    if (!lines.length) return;
    for (let offset = 0; offset < lines.length; offset += 9) {
      const slide = deck.addSlide();
      slide.background = { color: 'F4F7F3' };
      slide.addText(heading, {
        x: 0.85,
        y: 0.65,
        w: 11.65,
        h: 1.15,
        margin: 0,
        fontFace,
        fontSize: 29,
        color: '173B39',
        bold: true,
        fit: 'shrink',
      });
      slide.addText(lines.slice(offset, offset + 9).join('\n'), {
        x: 0.85,
        y: 2.02,
        w: 11.65,
        h: 4.72,
        margin: 0,
        valign: 'top',
        fontFace,
        fontSize: 18,
        color: '22302D',
        lineSpacing: 28,
      });
    }
    lines = [];
  }

  for (const node of parseForExport(markdown).children) {
    if (node.type === 'heading') {
      flush();
      heading = node.children.map(plainText).join('') || title;
      continue;
    }
    const text =
      node.type === 'list'
        ? node.children
            .map(
              (item, index) =>
                `${node.ordered ? `${(node.start ?? 1) + index}.` : '•'} ${plainText(item).replace(/\n/g, ' ')}`,
            )
            .join('\n')
        : plainText(node);
    lines.push(...wrap(text, 86));
  }
  flush();
  const bytes = await deck.write({ outputType: 'uint8array', compression: true });
  if (!(bytes instanceof Uint8Array)) throw new Error('PowerPoint 未生成可保存的文件。');
  return bytes;
}
