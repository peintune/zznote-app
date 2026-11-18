/**
 * renderer 入口（UI-01）。
 *
 * 从 esbuild IIFE 换成 Vite + Vue：外壳需要组件化、状态管理和热更新，
 * IIFE 单文件已经撑不住（见 ADR 0014）。
 */

import { createPinia } from 'pinia';
import { createApp } from 'vue';

import AppShell from './components/AppShell.vue';
import { applySavedAppearance } from './lib/color-themes';
import './styles/tokens.css';
import './styles/color-themes.css';

/**
 * 平台标记先于挂载写进根元素（UI-03）。
 *
 * 标题栏要让开 macOS 的红黄绿按钮，而 `--zz-traffic-light-width` 只能由 CSS
 * 按平台决定。这里用 UA 同步判断（Electron 的 UA 一定带 Macintosh / Windows /
 * Linux），避免等 `app.getInfo()` 才布局导致标题栏先左后右地跳一下。
 */
const ua = navigator.userAgent;
const platform = ua.includes('Macintosh') ? 'darwin' : ua.includes('Windows') ? 'win32' : 'linux';
document.documentElement.dataset.platform = platform;
applySavedAppearance();

const app = createApp(AppShell);
app.use(createPinia());
app.mount('#app');
