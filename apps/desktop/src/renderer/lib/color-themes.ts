export type ColorTheme = 'celadon' | 'vermilion' | 'graphite' | 'cobalt' | 'lilac';
export type ThemeMode = 'light' | 'dark' | 'system';

export const COLOR_THEMES = [
  { id: 'celadon', label: 'themeCeladon', description: 'themeCeladonHint', mode: 'light' },
  { id: 'vermilion', label: 'themeVermilion', description: 'themeVermilionHint', mode: 'light' },
  { id: 'graphite', label: 'themeGraphite', description: 'themeGraphiteHint', mode: 'dark' },
  { id: 'cobalt', label: 'themeCobalt', description: 'themeCobaltHint', mode: 'light' },
  { id: 'lilac', label: 'themeLilac', description: 'themeLilacHint', mode: 'light' },
] as const;

/** 缺少配色时使用石墨琥珀，缺少明暗偏好时使用配色的推荐模式。 */
export function readAppearance(value: unknown): { colorTheme: ColorTheme; theme: ThemeMode } {
  const raw = value && typeof value === 'object' ? value : {};
  const color = 'colorTheme' in raw ? raw.colorTheme : undefined;
  const mode = 'theme' in raw ? raw.theme : undefined;
  const palette = COLOR_THEMES.find((item) => item.id === color);
  return {
    colorTheme: palette?.id ?? 'graphite',
    theme:
      mode === 'light' || mode === 'dark' || mode === 'system' ? mode : (palette?.mode ?? 'dark'),
  };
}

/** 首屏同步应用，避免等待 Vue 挂载时闪回旧配色。 */
export function applySavedAppearance(): void {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem('zznote.ui') ?? 'null');
  } catch {
    raw = null;
  }
  const { colorTheme, theme } = readAppearance(raw);
  document.documentElement.dataset.colorTheme = colorTheme;
  document.documentElement.dataset.theme =
    theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : theme;
}
