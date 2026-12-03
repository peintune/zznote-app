<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import { COLOR_THEMES, type ThemeMode } from '../lib/color-themes';
import { useUiStore } from '../stores/ui';
import SettingsShortcut from './SettingsShortcut.vue';
import ZzIcon from './ZzIcon.vue';

const ui = useUiStore();
const modes: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: t('settingsThemeLight') },
  { value: 'dark', label: t('settingsThemeDark') },
  { value: 'system', label: t('settingsThemeSystem') },
];
</script>

<template>
  <div class="appearance">
    <h2>{{ t('themePalette') }}</h2>
    <p class="hint">{{ t('themePaletteHint') }}</p>
    <div class="theme-grid" role="group" :aria-label="t('themePalette')">
      <button
        v-for="item in COLOR_THEMES"
        :key="item.id"
        class="theme-option"
        :class="{ selected: ui.colorTheme === item.id }"
        :aria-pressed="ui.colorTheme === item.id"
        :data-color="item.id"
        @click="ui.setColorTheme(item.id)"
      >
        <span
          class="theme-preview"
          :data-color-theme="item.id"
          :data-theme="item.mode"
          aria-hidden="true"
        >
          <span class="preview-header"><i /><i /><i /><b /></span>
          <span class="preview-columns">
            <span class="preview-nav"><i /><i /><i /><i /></span>
            <span class="preview-page"><b /><i /><i /><i /><i /></span>
            <span class="preview-assistant"><b /><i /><i /><span /></span>
          </span>
        </span>
        <span class="theme-label"
          >{{ t(item.label) }}<ZzIcon v-if="ui.colorTheme === item.id" name="check" :size="16"
        /></span>
        <span class="theme-hint">{{ t(item.description) }}</span>
      </button>
    </div>
    <section class="display">
      <h2>{{ t('settingsDisplay') }}</h2>
      <div class="appearance-field">
        <span>{{ t('themeMode') }}</span>
        <div class="segmented" role="group" :aria-label="t('themeMode')">
          <button
            v-for="mode in modes"
            :key="mode.value"
            :aria-pressed="ui.theme === mode.value"
            @click="ui.setTheme(mode.value)"
          >
            {{ mode.label }}
          </button>
        </div>
      </div>
      <div class="appearance-field">
        <span>{{ t('settingsLanguage') }}</span><span class="hint">{{
          t('settingsLanguageZhCN')
        }}</span>
      </div>
      <label class="appearance-field">
        <span>{{ t('settingsRightPanel') }}</span><input
          type="checkbox"
          :checked="ui.panelVisible"
          @change="ui.togglePanel()"
        />
      </label>
    </section>
    <SettingsShortcut kind="capture" />
  </div>
</template>

<style scoped src="../styles/settings-appearance.css"></style>
