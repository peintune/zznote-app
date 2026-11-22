<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { useVaultStore } from '../stores/vault';
import SettingsAccount from './SettingsAccount.vue';
import SettingsAppearance from './SettingsAppearance.vue';
import SettingsAi from './SettingsAi.vue';
import SettingsPrivacy from './SettingsPrivacy.vue';
import SettingsFeedback from './SettingsFeedback.vue';
import SettingsMcp from './SettingsMcp.vue';
import SettingsLegal from './SettingsLegal.vue';
import SettingsUpdate from './SettingsUpdate.vue';
import ZzIcon from './ZzIcon.vue';

const vault = useVaultStore();

const emit = defineEmits<{ back: [] }>();

const sections = {
  appearance: { label: 'settingsAppearance', hint: 'settingsAppearanceHint', icon: 'palette' },
  ai: { label: 'settingsAi', hint: 'aiIntro', icon: 'sparkles' },
  account: { label: 'settingsAccount', hint: 'settingsAccountHint', icon: 'user' },
  mcp: { label: 'settingsMcp', hint: 'settingsMcpHint', icon: 'plug' },
  privacy: { label: 'settingsTelemetry', hint: 'settingsPrivacyHint', icon: 'shield' },
  about: { label: 'settingsAbout', hint: 'settingsAboutHint', icon: 'info' },
} as const;

type SectionKey = keyof typeof sections;

const props = defineProps<{ initial?: 'ai' | 'appearance' }>();
const active = ref<SectionKey>(props.initial ?? 'appearance');
const current = computed(() => sections[active.value]);
const content = ref<HTMLElement | null>(null);

watch(active, () => content.value?.scrollTo(0, 0));

const versions = ref({ version: '-', electron: '-', node: '-' });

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
    <nav class="nav" :aria-label="t('settingsTitle')">
      <button class="back" @click="emit('back')">
        <ZzIcon name="arrow-left" :size="16" />
        {{ t('layoutBack') }}
      </button>
      <p class="nav-title">{{ t('settingsTitle') }}</p>
      <button
        v-for="(section, key) in sections"
        :key="key"
        class="nav-item"
        :class="{ active: active === key }"
        :aria-current="active === key ? 'page' : undefined"
        @click="active = key"
      >
        <ZzIcon :name="section.icon" :size="17" />
        {{ t(section.label) }}
      </button>
    </nav>

    <div ref="content" class="content">
      <div class="page">
        <header class="page-header">
          <h1>{{ t(current.label) }}</h1>
          <p>{{ t(current.hint) }}</p>
        </header>

        <SettingsAppearance v-if="active === 'appearance'" />
        <SettingsAi v-else-if="active === 'ai'" />
        <SettingsAccount v-else-if="active === 'account'" />
        <SettingsPrivacy v-else-if="active === 'privacy'" />
        <SettingsMcp v-else-if="active === 'mcp'" />

        <template v-else>
          <section class="section">
            <h2>{{ t('settingsInstallation') }}</h2>
            <dl class="meta">
              <dt>{{ t('settingsAppVersion') }}</dt>
              <dd>{{ versions.version }}</dd>
              <dt>{{ t('vaultCurrent') }}</dt>
              <dd>{{ vault.current?.root ?? '—' }}</dd>
            </dl>
            <details class="diagnostics">
              <summary>{{ t('settingsDiagnostics') }}</summary>
              <dl class="meta">
                <dt>{{ t('settingsElectronVersion') }}</dt>
                <dd>{{ versions.electron }}</dd>
                <dt>{{ t('settingsNodeVersion') }}</dt>
                <dd>{{ versions.node }}</dd>
              </dl>
            </details>
          </section>
          <section class="section">
            <h2>{{ t('updateTitle') }}</h2>
            <SettingsUpdate />
            <SettingsLegal />
            <p class="note">{{ t('settingsLocalFirst') }}</p>
          </section>
          <section class="section">
            <h2>{{ t('feedbackTitle') }}</h2>
            <SettingsFeedback />
          </section>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped src="../styles/settings-view.css"></style>
