<!--
  顶部标题栏（UI-01 / UI-04）。

  用户反馈两点：
  1. 左上角的侧栏开关被 macOS 的红黄绿压住；
  2. 右上角的设置按钮用不上（设置已经移进侧栏底部的「更多」里）。

  所以这一条**只用于拖动窗口**，不放开关、不放目录名、不放设置。
  窗口身份由 macOS 自己的窗口标题承担（`BrowserWindow.title` 已是应用名），
  应用内不再重复一遍——顶栏塞目录名只会让两处信息打架。

  侧栏开关改成**悬浮在左下角的按钮**（`AppShell.vue` 的 `.sidebar-fab`）：
  侧栏收起时它出现在侧栏本该出现的位置，点一下原地展开，比顶栏一个图标更好找。

  macOS 安全区：`titleBarStyle: 'hidden'` 下红黄绿固定在左上角
  （trafficLightPosition 16,16），否则 38px 的高度里什么都放不下。
-->
<template>
  <header class="titlebar zz-drag" />
</template>

<style scoped>
.titlebar {
  height: var(--zz-titlebar-height);
  flex: 0 0 auto;
  /*
    比标签栏深一档（canvas vs surface）：两者都是 38/36px 的窄条，同色会连成
    一整块，用户根本看不出「上面这条是窗口栏」。
  */
  background: var(--zz-bg-surface);
  border-bottom: 1px solid var(--zz-border-subtle);
  /* 双击标题栏 = 缩放窗口，是 macOS 的标准行为 */
  user-select: none;
}
</style>
