/**
 * renderer 入口（UI-01）。
 *
 * 从 esbuild IIFE 换成 Vite + Vue：外壳需要组件化、状态管理和热更新，
 * IIFE 单文件已经撑不住（见 ADR 0014）。
 */

import { createPinia } from 'pinia';
import { createApp } from 'vue';

import QuickCaptureWindow from './components/QuickCaptureWindow.vue';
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

/*
  ED-08：快速记录小窗与主窗口共用同一个 renderer 包，用 `?view=capture` 选根组件。
  主窗口的根组件用动态 import 加载，小窗因此不会为了一个输入框把整个外壳
  （文件树、编辑器、各 store）都初始化一遍：小窗要在按下快捷键后立刻能打字。
*/
const view = new URLSearchParams(location.search).get('view');
if (view === 'capture') {
  createApp(QuickCaptureWindow).mount('#app');
} else {
  const component =
    view === 'assistant'
      ? import('./components/StandaloneAssistant.vue')
      : import('./components/AppShell.vue');
  void component.then(({ default: root }) => {
    const app = createApp(root);
    app.use(createPinia());
    app.mount('#app');
  });
}
