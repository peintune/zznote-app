<!--
  内联 SVG 图标（替代旧版的 remixicon，见手册 13 的 C3：不引入 UI 组件库与图标字体）。

  描边与实心图标使用同一套尺寸和主题颜色。
-->
<script setup lang="ts">
import { computed } from 'vue';

/** 24x24 viewBox 的 path 数据。 */
const PATHS: Record<string, string> = {
  sidebar: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 5v14',
  panel: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM15 5v14',
  settings: 'M4 7h9m4 0h3M4 12h3m4 0h9m-16 5h11m4 0h1M15 4v6m-6-1v6m8-1v6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  'folder-open':
    'M3 17V7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 17l2-5a2 2 0 0 1 2-1h13a1 1 0 0 1 1 1.4l-2 5.3a2 2 0 0 1-2 1.3H5a2 2 0 0 1-2-2z',
  'arrow-left': 'M19 12H5m6-6-6 6 6 6',
  filter: 'M4 6h16M7 12h10m-7 6h4',
  locate:
    'M12 3v3m0 12v3M3 12h3m12 0h3M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  palette:
    'M12 3a9 9 0 1 0 0 18h1a1.5 1.5 0 0 0 1-2.6 1.5 1.5 0 0 1 1-2.6h2a4 4 0 0 0 4-4.2A9 9 0 0 0 12 3zM7.5 11h.01M10 7.5h.01M14 7.5h.01M17 10h.01',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1',
  shield: 'M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6zM9 12l2 2 4-4',
  save: 'M5 4h12l3 3v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 4v5h8V4M8 20v-7h8v7',
  file: 'M6 3h7l5 5v13H6zM13 3v5h5',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4v10m0 0l-4-4m4 4l4-4M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  'chevron-down': 'M6 9l6 6 6-6',
  plug: 'M9 3v5m6-5v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4',
  sparkles: 'M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8zM19 14v6m-3-3h6',
  assistant:
    'M9.5 3.5 11.4 9.1 17 11l-5.6 1.9-1.9 5.6-1.9-5.6L2 11l5.6-1.9zM18.5 12.5l1 3 3 1-3 1-1 3-1-3-3-1 3-1z',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM20 20l-4.8-4.8',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  theme: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  outline: 'M4 6h16M4 12h11M4 18h7',
  note: 'M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5M8.5 12h7m-7 4H14',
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

  // ---- UI-04：文件类型图标（不同颜色配不同形状，一眼区分） ----
  // 图片：山 + 太阳的经典相框
  'file-image': 'M4 5h16v14H4zM4 15l4-4 3 3 3-3 6 6M15 9h.01',
  // 代码：尖括号
  'file-code': 'M9 8l-4 4 4 4M15 8l4 4-4 4M13 6l-2 12',
  // 表格：格子
  'file-sheet': 'M4 5h16v14H4zM4 10h16M4 14h16M10 5v14M15 5v14',
  'file-pdf':
    'M6 2.5h8l4 4V21H6zM14 2.5v4h4M8 17c1 1.5 5.6-5 4.7-7.3-.4-1-1.5-.4-1.5.5 0 3 3.2 6.1 4.7 5.2 1.4-1.6-5.6-1.8-7.9 1.6z',
  // 通用文档：带折角与段落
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
  'file-pages': 'M5 3h8l4 4v2M5 3v18h12v-4M9 17l1-3 7.5-7.5 2.5 2.5-7.5 7.5zM16 8l2.5 2.5',
  'file-numbers': 'M4 4h16v16H4zM8 16v-4m4 4V8m4 8v-6',
  'file-keynote': 'M4 5h16l-2 10H6zM12 15v5m-4 0h8M8 10h8',
  // 通用文件：空白页折角
  'file-plain': 'M6 3h8l4 4v14H6zM14 3v4h4',
};

/** 小尺寸 Office 图标以 W、X、P 为主，右侧轮廓呼应文档、表格和演示文稿。 */
const OFFICE_ICONS: Readonly<Record<string, { backdrop: string; badge: string; letter: string }>> =
  {
    'file-word': {
      backdrop: 'M8 2.5h11a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8z',
      badge:
        'M3 5.5h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM17.5 7h2v2h-2zM17.5 11h2v2h-2zM17.5 15h2v2h-2z',
      letter:
        'M3.5 8.5l1.6 7h1.7l1.7-4.6 1.7 4.6h1.7l1.6-7h-1.8l-1 4.7-1.5-4.7H7.8l-1.6 4.7-1-4.7z',
    },
    'file-excel': {
      backdrop: 'M9 2.5h12a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H9z',
      badge:
        'M3 5.5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM16 7h2v2h-2zM19.5 7h2v2h-2zM16 11h2v2h-2zM19.5 11h2v2h-2zM16 15h2v2h-2zM19.5 15h2v2h-2z',
      letter: 'M4 8.5l2.9 3.5L4 15.5h2.2l1.9-2.3 1.9 2.3h2.2L9.3 12l2.9-3.5H10l-1.9 2.3-1.9-2.3z',
    },
    'file-powerpoint': {
      backdrop: 'M23 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z',
      badge:
        'M3 5.5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM16.5 4.4a8 8 0 0 1 5 6.8h-5z',
      letter: 'M5 8.5v7h1.8v-2.3h1.6a2.35 2.35 0 0 0 0-4.7zM6.8 10h1.4a.85.85 0 0 1 0 1.7H6.8z',
    },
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

const officeIcon = computed(() => OFFICE_ICONS[props.name]);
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
    <g v-if="officeIcon" fill="currentColor" stroke="none">
      <path :d="officeIcon.backdrop" opacity=".4" />
      <path :d="officeIcon.badge" />
      <path
        :d="officeIcon.letter"
        fill="var(--zz-bg-surface)"
        fill-rule="evenodd"
        transform="translate(-1.2 -1.8) scale(1.15)"
      />
    </g>
    <template v-else>
      <path v-for="(path, index) in pathList" :key="index" :d="path" />
    </template>
  </svg>
</template>

<style scoped>
.zz-icon {
  flex: 0 0 auto;
  display: block;
}
</style>
