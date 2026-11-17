<!--
  内联 SVG 图标（替代旧版的 remixicon，见手册 13 的 C3：不引入 UI 组件库与图标字体）。

  用 path 数据表而不是 100 个组件文件：图标数量在 20 个左右，
  一个 map 更好维护；新增图标只加一条 path。
-->
<script setup lang="ts">
import { computed } from 'vue';

/** 24x24 viewBox 的 path 数据。 */
const PATHS: Record<string, string> = {
  sidebar: 'M3 4h18v16H3zM9 4v16',
  panel: 'M3 4h18v16H3zM15 4v16',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 4.6 15H4a2 2 0 1 1 0-4h.6a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 11 4.6V4a2 2 0 1 1 4 0v.6a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.6a1.6 1.6 0 0 0-1.5 1z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  'folder-open': 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H6.5L3 17zM3 17l2.5-7H21l-2.5 7z',
  file: 'M6 3h7l5 5v13H6zM13 3v5h5',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4v10m0 0l-4-4m4 4l4-4M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  'chevron-down': 'M6 9l6 6 6-6',
  // PLT-03：Pro 引导用的星形图标。
  sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  theme: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  outline: 'M4 6h16M4 12h11M4 18h7',
  note: 'M5 3h9l5 5v13H5zM8 12h8M8 16h5',
  // ED-06：日历（每日笔记）、收集箱（快速记录）、历史（时钟回退）。
  calendar: 'M4 6h16v14H4zM8 3v4M16 3v4M4 10h16',
  inbox: 'M4 13h4l1 3h6l1-3h4M4 13l2-8h12l2 8v6H4z',
  history: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4M12 8v4l3 2',
  check: 'M5 13l4 4L19 7',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  // UI-03：系统打开 / 回收站 / 重命名 / 复制路径 / 侧栏收起。
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  trash: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13M10 11v6M14 11v6',
  edit: 'M4 20h4L20 8l-4-4L4 16zM14 6l4 4',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  'panel-collapse': 'M4 4v16M20 4v16M15 12H9m0 0l3-3m-3 3l3 3',

  // ---- UI-04：文件类型图标（不同颜色配不同形状，一眼区分） ----
  // 图片：山 + 太阳的经典相框
  'file-image': 'M4 5h16v14H4zM4 15l4-4 3 3 3-3 6 6M15 9h.01',
  // 代码：尖括号
  'file-code': 'M9 8l-4 4 4 4M15 8l4 4-4 4M13 6l-2 12',
  // 表格：格子
  'file-sheet': 'M4 5h16v14H4zM4 10h16M4 14h16M10 5v14M15 5v14',
  // PDF / 文档：带折角与文字行
  'file-pdf': 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h4',
  // Office 文档：带折角与段落
  'file-doc': 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 15h6M9 18h3',
  // 演示文稿：屏幕 + 底座
  'file-slide': 'M4 4h16v11H4zM12 15v4M9 21h6',
  // 音频：音符
  'file-audio':
    'M9 18V6l10-2v12M9 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0M19 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  // 视频：播放三角
  'file-video': 'M3 5h18v14H3zM10 9l5 3-5 3z',
  // 压缩包：拉链
  'file-zip': 'M6 3h12v18H6zM12 3v6M12 11v2M12 15v2',
  // 通用文件：空白页折角
  'file-plain': 'M6 3h8l4 4v14H6zM14 3v4h4',
};

const props = withDefaults(
  defineProps<{
    name: keyof typeof PATHS | string;
    size?: number;
    /** 描边宽度，默认 1.6，视觉上和 13px 文字更配。 */
    stroke?: number;
  }>(),
  { size: 16, stroke: 1.6 },
);

const FALLBACK = PATHS.info as string;
const d = computed<string>(() => PATHS[props.name] ?? FALLBACK);
const pathList = computed(() =>
  d.value
    .split('M')
    .filter(Boolean)
    .map((part) => `M${part}`),
);
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    :stroke-width="stroke"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class="zz-icon"
  >
    <path v-for="(path, index) in pathList" :key="index" :d="path" />
  </svg>
</template>

<style scoped>
.zz-icon {
  flex: 0 0 auto;
  display: block;
}
</style>
