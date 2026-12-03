/**
 * 上下文菜单项类型（UI-02 / UI-03）。
 *
 * 从 `ContextMenu.vue` 抽出来：`<script setup>` 里的类型导出在 vue-tsc 下
 * 虽然可用，但会让「组件 → composable」形成反向依赖；类型放独立文件更清晰。
 */

export interface MenuItem {
  key: string;
  label: string;
  icon?: string;
  disabled?: boolean;
  danger?: boolean;
  /** 该项只用于断行，渲染成 hr 而不是按钮。 */
  divider?: boolean;
  /** 右对齐的快捷键提示（纯展示，不绑定按键）。 */
  hint?: string;
}
