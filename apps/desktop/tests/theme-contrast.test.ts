import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  new URL('../src/renderer/styles/color-themes.css', import.meta.url),
  'utf8',
);
const tokens = readFileSync(new URL('../src/renderer/styles/tokens.css', import.meta.url), 'utf8');
const viewer = readFileSync(
  new URL('../src/renderer/components/viewers/TextViewer.vue', import.meta.url),
  'utf8',
);
function colors(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/(--zz-[\w-]+):\s*(#[\da-f]{6})/gi)].map((m) => [m[1]!, m[2]!]),
  );
}
function luminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/../g)!
    .map((part) => {
      const value = parseInt(part, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}
function contrast(a: string, b: string): number {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}
describe('主题文字与源码选区可读性', () => {
  const palettes = [
    ...css.matchAll(
      /:root\[data-color-theme='([^']+)'\]\[data-theme='(light|dark)'\][^{]+\{([^}]+)\}/g,
    ),
  ];
  it('十种配色/明暗下 UI 文字和代码色均达到 4.5:1', () => {
    expect(palettes).toHaveLength(10);
    for (const match of palettes) {
      const mode = match[2]!;
      const base =
        mode === 'light'
          ? /:root\s*\{([^}]+)\}/.exec(tokens)?.[1]
          : /\[data-theme='dark'\]\s*\{([^}]+)\}/.exec(tokens)?.[1];
      const override =
        new RegExp(`:root\\[data-theme='${mode}'\\]\\s*\\{([^}]+)\\}`).exec(css)?.[1] ?? '';
      const palette = { ...colors(base ?? ''), ...colors(override), ...colors(match[3]!) };
      for (const role of ['--zz-text-primary', '--zz-text-secondary', '--zz-text-tertiary']) {
        for (const bg of ['--zz-bg-canvas', '--zz-bg-surface']) {
          expect(
            contrast(palette[role]!, palette[bg]!),
            `${match[1]}/${mode} ${role} on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const role of Object.keys(palette).filter((key) => key.startsWith('--zz-code-'))) {
        expect(
          contrast(palette[role]!, palette['--zz-bg-surface']!),
          `${match[1]}/${mode} ${role}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it('镜像高亮上方的透明 textarea 必须使用半透明选区', () => {
    const token = /\.source::selection\s*\{[^}]*background:\s*var\((--zz-[\w-]+)\)/.exec(
      viewer,
    )?.[1];
    expect(token).toBeTruthy();
    const declaration = new RegExp(`${token}:\\s*([^;]+);`).exec(css)?.[1] ?? '';
    expect(declaration).toContain('transparent');
  });
});
