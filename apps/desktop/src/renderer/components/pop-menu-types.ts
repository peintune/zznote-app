/**
 * 弹出菜单项类型（UI-03）。
 *
 * 单独成文件：`<script setup>` 里不能有 ES 导出，而 `ContextMenu.vue` 与
 * `PopMenu.vue` 的两种菜单又要共用同一套形状，放类型文件最省事。
 */

export interface PopMenuItem {
  key: string;
  label: string;
  icon?: string;
  /** 右侧的勾选标记（用于「当前目录」）。 */
  checked?: boolean;
  danger?: boolean;
  divider?: boolean;
  /** 该项禁用（例如根目录不能重命名）。 */
  disabled?: boolean;
}
