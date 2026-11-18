export type ColorTheme = 'celadon' | 'vermilion' | 'graphite' | 'cobalt' | 'lilac';
export type ThemeMode = 'light' | 'dark' | 'system';

export const COLOR_THEMES = [
  { id: 'celadon', label: 'themeCeladon', description: 'themeCeladonHint', mode: 'light' },
  { id: 'vermilion', label: 'themeVermilion', description: 'themeVermilionHint', mode: 'light' },
  { id: 'graphite', label: 'themeGraphite', description: 'themeGraphiteHint', mode: 'dark' },
  { id: 'cobalt', label: 'themeCobalt', description: 'themeCobaltHint', mode: 'light' },
  { id: 'lilac', label: 'themeLilac', description: 'themeLilacHint', mode: 'light' },
] as const;

/** 只允许固定主题 ID 与明暗值进入 DOM；旧偏好缺少配色时平滑采用青瓷。 */
export function readAppearance(value: unknown): { colorTheme: ColorTheme; theme: ThemeMode } {
  const raw = value && typeof value === 'object' ? value : {};
  const color = 'colorTheme' in raw ? raw.colorTheme : undefined;
  const mode = 'theme' in raw ? raw.theme : undefined;
  return {
    colorTheme: COLOR_THEMES.find((item) => item.id === color)?.id ?? 'celadon',
    theme: mode === 'light' || mode === 'dark' || mode === 'system' ? mode : 'light',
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
