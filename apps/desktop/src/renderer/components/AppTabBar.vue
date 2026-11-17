<!--
  多标签页栏（UI-01 / UI-07）。
  标签去重与激活逻辑在 vault store 的 openTab / closeTab 里，这里只负责渲染与交互。

  UI-07：关闭改成 **emit 事件**而不是直接调 `vault.closeTab`。
  因为关闭前要检查未保存改动（可能弹确认框），而那个流程在外壳里；
  组件自己调 store 会绕过拦截，正是上一版丢内容的直接原因。
-->
<script setup lang="ts">
import { useVaultStore } from '../stores/vault';
import ZzIcon from './ZzIcon.vue';

const vault = useVaultStore();

const emit = defineEmits<{ close: [relPath: string] }>();

function close(event: Event, relPath: string): void {
  // 避免点关闭时同时触发标签激活。
  event.stopPropagation();
  emit('close', relPath);
}

function onAuxClick(event: MouseEvent, relPath: string): void {
  // 中键关闭，符合浏览器/编辑器的习惯。
  if (event.button === 1) close(event, relPath);
}
</script>

<template>
  <div v-if="vault.tabs.length > 0" class="tabbar">
    <div class="tabs">
      <button
        v-for="tab in vault.tabs"
        :key="tab.relPath"
        class="tab"
        :class="{ active: tab.relPath === vault.activePath }"
        :title="tab.relPath"
        @click="vault.activePath = tab.relPath"
        @auxclick="onAuxClick($event, tab.relPath)"
      >
        <span class="label">{{ tab.title }}</span>
        <span v-if="tab.dirty" class="dirty" />
        <span class="close" @click="close($event, tab.relPath)">
          <ZzIcon name="close" :size="11" />
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.tabbar {
  height: var(--zz-tabbar-height);
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  background: var(--zz-bg-canvas);
  border-bottom: 1px solid var(--zz-border-subtle);
  overflow: hidden;
}

.tabs {
  display: flex;
  align-items: stretch;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--zz-space-2) 0 var(--zz-space-3);
  max-width: 200px;
  border-right: 1px solid var(--zz-border-subtle);
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-md);
  white-space: nowrap;
  position: relative;
}

.tab:hover {
  background: var(--zz-bg-hover);
}

.tab.active {
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
}

/* 选中标签顶部一条品牌色，和「当前在编辑哪篇」强关联 */
.tab.active::before {
  content: '';
  position: absolute;
  inset: 0 0 auto 0;
  height: 2px;
  background: var(--zz-brand);
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--zz-brand);
  flex: 0 0 auto;
}

.close {
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-tertiary);
  opacity: 0;
}

.tab:hover .close,
.tab.active .close {
  opacity: 1;
}

.close:hover {
  background: var(--zz-bg-active);
  color: var(--zz-text-primary);
}
</style>
