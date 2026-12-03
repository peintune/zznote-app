<!--
  AI 服务设置（AI-09）。

  ## 密钥只进不出

  表单在 `SettingsAiForm.vue` 里，它自己管密钥草稿，挂载时从空开始、
  保存后立刻清空。**已保存的密钥永远不会被填回输入框**——服务端根本
  不返回它（见 `ai-config-ipc.ts` 的说明）。

  这不是麻烦，是必要的：能回读意味着 renderer 内存里有明文，
  一次 XSS 或一次调试协议连接就泄了。

  ## 一个 provider 就够用，但保留多 provider

  `routing` 有四个用途（chat/judge/complete/organize）。多数人只配一个，
  所以「对话」之外的三档收在「高级」里——不逼用户理解
  「为什么判定要用另一个模型」。

  ## 判定服务（AI-14）

  「添加判定服务（JEV）」建一个 `systemone` 类型的服务。它只能用于「证据判定」，
  下拉框里据此过滤（`routableProviders`）。新建的 id 由 `newProviderId` 生成，
  不再写死 `default`——那会让第二个服务覆盖第一个。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { useProviderTest } from '../composables/useProviderTest';
import { isCreating, newDraft, routableProviders, type EditingState } from '../lib/ai-providers';
import { errorText, unwrap } from '../lib/ipc';
import ZzIcon from './ZzIcon.vue';
import SettingsAiSource from './SettingsAiSource.vue';
import SettingsAiForm, { type ProviderDraft } from './SettingsAiForm.vue';
import SettingsAgentSearch from './SettingsAgentSearch.vue';
import SettingsShortcut from './SettingsShortcut.vue';

interface ProviderView extends ProviderDraft {
  hasKey: boolean;
}

interface Routing {
  chat: string;
  judge: string;
  complete: string;
  organize: string;
}

const purposes = ['judge', 'complete', 'organize'] as const;

const providers = ref<ProviderView[]>([]);
const routing = ref<Routing>({ chat: '', judge: '', complete: '', organize: '' });
const secure = ref(true);
const revision = ref(0);
const loading = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const showAdvanced = ref(false);
/** `null` = 没在编辑；`'new'` / `'new-judge'` = 新建对话 / 判定服务；其它 = 编辑某个 id。 */
const editing = ref<EditingState>(null);
const probe = useProviderTest();

/** 传给表单的初值。新建时由 `newDraft` 生成，id 保证不与已有服务重复。 */
const draft = computed<ProviderDraft>(() => {
  if (editing.value === null || isCreating(editing.value)) {
    return newDraft(
      editing.value === 'new-judge' ? 'systemone' : 'chat',
      providers.value.map((item) => item.id),
      { judgeLabel: t('aiJudgeLabelDefault'), judgeModel: t('aiJudgeModelDefault') },
    );
  }
  const existing = providers.value.find((item) => item.id === editing.value);
  if (!existing) {
    return { id: '', label: '', endpoint: '', model: '', stream: true, timeout: 120, kind: 'chat' };
  }
  const { hasKey, ...rest } = existing;
  void hasKey;
  return rest;
});

const hasExistingKey = computed(
  () => providers.value.find((item) => item.id === editing.value)?.hasKey ?? false,
);

async function refresh(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const data = await unwrap(window.zz.ai.getSettings({}));
    providers.value = data.providers;
    routing.value = data.routing;
    secure.value = data.secure;
    revision.value = data.revision;
    if (data.error) error.value = data.error;
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    loading.value = false;
  }
}

async function save(payload: {
  provider: ProviderDraft;
  key: string;
  sessionOnly: boolean;
}): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  error.value = null;
  notice.value = null;
  try {
    await unwrap(
      window.zz.ai.saveProvider({
        provider: {
          id: payload.provider.id.trim(),
          label: payload.provider.label.trim(),
          endpoint: payload.provider.endpoint.trim(),
          model: payload.provider.model.trim(),
          stream: payload.provider.stream,
          timeout: payload.provider.timeout,
          kind: payload.provider.kind,
        },
        // 空密钥表示「不改已保存的」，不传这个字段。
        ...(payload.key.trim() === '' ? {} : { key: payload.key.trim() }),
        sessionOnly: payload.sessionOnly,
        revision: revision.value,
      }),
    );
    probe.forget(payload.provider.id);
    editing.value = null;
    notice.value = t('aiSaved');
    await refresh();
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    saving.value = false;
  }
}

async function remove(id: string): Promise<void> {
  error.value = null;
  notice.value = null;
  try {
    await unwrap(window.zz.ai.removeProvider({ id }));
    probe.forget(id);
    await refresh();
  } catch (caught) {
    error.value = errorText(caught);
  }
}

async function setRouting(purpose: keyof Routing, id: string): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  error.value = null;
  try {
    await unwrap(window.zz.ai.setRouting({ routing: { [purpose]: id } }));
    await refresh();
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    saving.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <div class="ai-settings">
    <SettingsShortcut kind="assistant" />
    <SettingsAiSource
      :providers="providers"
      :selected="routing.chat"
      :disabled="loading || saving"
      @change="setRouting('chat', $event)"
    />

    <p v-if="!secure" class="warn">
      {{ t('aiNoSecureStorage') }}
    </p>

    <p v-if="error" class="error">
      {{ error }}
    </p>
    <p v-if="notice" class="notice">
      {{ notice }}
    </p>

    <div v-if="providers.length > 0" class="list">
      <div v-for="provider in providers" :key="provider.id" class="item">
        <div class="item-main">
          <span class="item-label">{{ provider.label }}</span>
          <span v-if="provider.kind === 'systemone'" class="item-badge">
            {{ t('aiBadgeJudge') }}
          </span>
          <span class="item-model">{{ provider.model }}</span>
          <span class="item-key" :class="{ ok: provider.hasKey }">
            {{ provider.hasKey ? t('aiKeySaved') : t('aiKeyMissing') }}
          </span>
        </div>
        <div class="item-actions">
          <button
            v-if="provider.kind === 'systemone'"
            :disabled="probe.testing.value !== null"
            @click="probe.run(provider.id, t('aiTestFailed'))"
          >
            {{ probe.testing.value === provider.id ? t('aiTesting') : t('aiTest') }}
          </button>
          <button @click="editing = provider.id">{{ t('aiEdit') }}</button>
          <button class="danger" @click="remove(provider.id)">{{ t('aiRemove') }}</button>
        </div>
        <p
          v-if="probe.results.value[provider.id]"
          class="probe"
          :class="{ ok: probe.results.value[provider.id]?.ok }"
        >
          {{ probe.results.value[provider.id]?.message }}
          <template v-if="probe.results.value[provider.id]?.ms">
            · {{ probe.results.value[provider.id]?.ms }} ms
          </template>
        </p>
      </div>
      <p v-if="providers.some((item) => item.kind === 'systemone')" class="hint">
        {{ t('aiTestPrivacy') }}
      </p>
    </div>
    <p v-else-if="!loading" class="empty">
      {{ t('aiEmpty') }}
    </p>

    <SettingsAiForm
      v-if="editing !== null"
      :initial="draft"
      :has-existing-key="hasExistingKey"
      :secure="secure"
      :saving="saving"
      @save="save"
      @cancel="editing = null"
    />

    <div v-else class="add-row">
      <button class="add" @click="editing = 'new'">
        <ZzIcon name="plus" :size="12" />
        {{ t('aiAdd') }}
      </button>
      <button class="add" @click="editing = 'new-judge'">
        <ZzIcon name="plus" :size="12" />
        {{ t('aiAddJudge') }}
      </button>
    </div>

    <template v-if="providers.length > 0">
      <button class="advanced-toggle" @click="showAdvanced = !showAdvanced">
        {{ showAdvanced ? t('aiAdvancedHide') : t('aiAdvancedShow') }}
      </button>

      <div v-if="showAdvanced" class="advanced">
        <p class="hint">
          {{ t('aiAdvancedHint') }}
        </p>
        <div v-for="purpose in purposes" :key="purpose" class="field">
          <label>{{ t(`aiPurpose_${purpose}`) }}</label>
          <select
            :value="routing[purpose]"
            @change="setRouting(purpose, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ t('aiPurposeFollowChat') }}</option>
            <option
              v-for="provider in routableProviders(providers, purpose)"
              :key="provider.id"
              :value="provider.id"
            >
              {{ provider.label }}
            </option>
          </select>
        </div>
      </div>
    </template>
    <SettingsAgentSearch />
  </div>
</template>

<style scoped src="../styles/settings-ai.css"></style>
