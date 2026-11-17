<!--
  设置页（UI-01）：只做框架与「外观/关于」两节可用，其余节留占位。

  取舍：设置项一律存 localStorage（界面偏好），不进主进程配置——
  跨设备的配置、代理、AI Key 属于后续卡（AI-01 / PLT 系列）。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { useUiStore, type ThemeMode } from '../stores/ui';
import { useVaultStore } from '../stores/vault';
import SettingsAccount from './SettingsAccount.vue';
import SettingsAi from './SettingsAi.vue';
import SettingsPrivacy from './SettingsPrivacy.vue';
import SettingsFeedback from './SettingsFeedback.vue';
import SettingsLegal from './SettingsLegal.vue';
import SettingsUpdate from './SettingsUpdate.vue';
import ZzIcon from './ZzIcon.vue';

const ui = useUiStore();
const vault = useVaultStore();

const emit = defineEmits<{ back: [] }>();

const sections = [
  { key: 'general', label: t('settingsGeneral') },
  { key: 'appearance', label: t('settingsAppearance') },
  { key: 'editor', label: t('settingsEditor') },
  { key: 'index', label: t('settingsIndex') },
  { key: 'ai', label: t('settingsAi') },
  { key: 'account', label: t('settingsAccount') },
  { key: 'privacy', label: t('settingsTelemetry') },
  { key: 'about', label: t('settingsAbout') },
] as const;

type SectionKey = (typeof sections)[number]['key'];

const active = ref<SectionKey>('appearance');

const versions = ref({ version: '-', electron: '-', node: '-' });
const themes: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: t('settingsThemeLight') },
  { value: 'dark', label: t('settingsThemeDark') },
  { value: 'system', label: t('settingsThemeSystem') },
];

onMounted(async () => {
  try {
    const info = await window.zz.app.getInfo({});
    if (info.ok)
      versions.value = {
        version: info.data.version,
        electron: info.data.electron,
        node: info.data.node,
      };
  } catch {
    /* 取不到不影响使用。 */
  }
});
</script>

<template>
  <div class="settings">
    <nav class="nav">
      <button class="back" @click="emit('back')">
        <ZzIcon name="chevron" :size="13" class="back-icon" />
        {{ t('layoutBack') }}
      </button>
      <p class="nav-title">
        {{ t('settingsTitle') }}
      </p>
      <button
        v-for="section in sections"
        :key="section.key"
        class="nav-item"
        :class="{ active: active === section.key }"
        @click="active = section.key"
      >
        {{ section.label }}
      </button>
    </nav>

    <div class="content">
      <section v-if="active === 'appearance'">
        <h2>{{ t('settingsAppearance') }}</h2>

        <div class="field">
          <label>{{ t('settingsTheme') }}</label>
          <div class="segmented">
            <button
              v-for="item in themes"
              :key="item.value"
              :class="{ active: ui.theme === item.value }"
              @click="ui.setTheme(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="field">
          <label>{{ t('settingsLanguage') }}</label>
          <span class="value">{{ t('settingsLanguageZhCN') }}</span>
        </div>

        <div class="field">
          <label>{{ t('settingsRightPanel') }}</label>
          <input type="checkbox" :checked="ui.panelVisible" @change="ui.togglePanel()" />
        </div>
      </section>

      <section v-else-if="active === 'account'">
        <h2>{{ t('settingsAccount') }}</h2>
        <SettingsAccount />
      </section>

      <section v-else-if="active === 'ai'">
        <h2>{{ t('settingsAi') }}</h2>
        <SettingsAi />
      </section>

      <section v-else-if="active === 'privacy'">
        <h2>{{ t('settingsTelemetry') }}</h2>
        <SettingsPrivacy />
      </section>

      <section v-else-if="active === 'about'">
        <h2>{{ t('settingsAbout') }}</h2>
        <dl class="meta">
          <dt>{{ t('settingsAppVersion') }}</dt>
          <dd>{{ versions.version }}</dd>
          <dt>{{ t('settingsElectronVersion') }}</dt>
          <dd>{{ versions.electron }}</dd>
          <dt>{{ t('settingsNodeVersion') }}</dt>
          <dd>{{ versions.node }}</dd>
          <dt>{{ t('vaultCurrent') }}</dt>
          <dd>{{ vault.current?.root ?? '—' }}</dd>
        </dl>
        <h3>{{ t('updateTitle') }}</h3>
        <SettingsUpdate />
        <SettingsLegal />
        <h3>{{ t('feedbackTitle') }}</h3>
        <SettingsFeedback />
        <p class="note">
          {{ t('settingsLocalFirst') }}
        </p>
      </section>

      <section v-else>
        <h2>{{ sections.find((section) => section.key === active)?.label }}</h2>
        <p class="note">
          {{ t('welcomeRecentEmpty') }}
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings {
  flex: 1;
  display: flex;
  min-height: 0;
  overflow: hidden;
}

.nav {
  width: 180px;
  flex: 0 0 auto;
  padding: var(--zz-space-3) var(--zz-space-2);
  border-right: 1px solid var(--zz-border-subtle);
  background: var(--zz-bg-canvas);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.back {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px var(--zz-space-1);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
  border-radius: var(--zz-radius-sm);
}

.back:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.back-icon {
  transform: rotate(180deg);
}

.nav-title {
  margin: var(--zz-space-3) var(--zz-space-1) var(--zz-space-2);
  font-size: var(--zz-font-xs);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--zz-text-tertiary);
}

.nav-item {
  text-align: left;
  padding: 5px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-md);
  color: var(--zz-text-secondary);
}

.nav-item:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.nav-item.active {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: var(--zz-space-6);
  background: var(--zz-bg-surface);
}

h2 {
  margin: 0 0 var(--zz-space-5);
  font-size: var(--zz-font-xl);
  font-weight: 600;
}

.field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--zz-space-4);
  padding: var(--zz-space-3) 0;
  border-bottom: 1px solid var(--zz-border-subtle);
  font-size: var(--zz-font-md);
}

.field label {
  color: var(--zz-text-primary);
}

.value {
  color: var(--zz-text-secondary);
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-canvas);
  border: 1px solid var(--zz-border-subtle);
}

.segmented button {
  padding: 3px var(--zz-space-3);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.segmented button.active {
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  box-shadow: var(--zz-shadow-sm);
}

.meta {
  margin: 0;
  display: grid;
  grid-template-columns: 120px 1fr;
  gap: var(--zz-space-2) var(--zz-space-4);
  font-size: var(--zz-font-md);
}

.meta dt {
  color: var(--zz-text-tertiary);
}

.meta dd {
  margin: 0;
  color: var(--zz-text-primary);
  word-break: break-all;
}

.note {
  margin-top: var(--zz-space-5);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
}
</style>
