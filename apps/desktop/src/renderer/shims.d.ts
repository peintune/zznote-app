/**
 * renderer 的模块类型声明（UI-01）。
 *
 * TS 不认识 `.vue` 与 CSS 副作用导入，需要显式声明。
 * Vue SFC 的类型用 `DefineComponent` 兜底而非 vue-tsc 生成的精确类型——
 * 本仓库的类型检查只跑 `tsc`（scripts/check-types.mjs），引入 vue-tsc 会让
 * 检查链多一个工具；组件内部的 `lang="ts"` 已经由 tsc 单独检查。
 */

declare module '*.vue' {
  import type { DefineComponent } from 'vue';

  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

declare module '*.css' {
  const content: string;
  export default content;
}

declare module '*.svg' {
  const src: string;
  export default src;
}
