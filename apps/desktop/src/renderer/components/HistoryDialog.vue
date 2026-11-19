<!--
  历史版本对话框（ED-06）。

  左列是快照列表（时间 + 大小），右侧是选中快照的正文预览。
  免费版只列最近 3 份（主进程侧就过滤了，界面不需要再判）。

  为什么预览而不是 diff：真正有用的操作是「看看那时的内容 → 恢复」，
  而 diff 视图在只有 markdown 纯文本时不比原文更易读（还容易让人误以为
  只能看差异）。恢复前主进程会把当前内容也存一份快照，所以「恢复错了」
  还能再恢复回来。
-->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap, UiError } from '../lib/ipc';
import { useVaultStore } from '../stores/vault';
import { useAccountStore } from '../stores/account';
import { useAiAccountUi } from '../stores/ai-account-ui';
// 样式外置（见 history-dialog.css 顶部说明）。
import '../styles/history-dialog.css';

const emit = defineEmits<{ close: []; restored: [] }>();

const vault = useVaultStore();
const account = useAccountStore();
const accountUi = useAiAccountUi();

interface Snapshot {
  at: number;
  size: number;
}

const snapshots = ref<Snapshot[]>([]);
const selected = ref<number | null>(null);
const preview = ref('');
const loading = ref(false);
const restoring = ref(false);
const error = ref<string | null>(null);

const relPath = computed(() => vault.activePath);

/** 时间显示：同一天只显示时间，跨天显示日期。 */
function formatAt(at: number): string {
  const date = new Date(at);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (sameDay) return `${hh}:${mm}`;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${hh}:${mm}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function loadList(): Promise<void> {
  const path = relPath.value;
  if (!path) return;
  loading.value = true;
  error.value = null;
  try {
    const data = await unwrap(window.zz.history.list({ relPath: path }));
    snapshots.value = data.snapshots;
    // 默认选中最新一份：用户打开对话框最可能想看「刚才那份」。
    selected.value = data.snapshots[0]?.at ?? null;
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    loading.value = false;
  }
}

async function loadPreview(at: number): Promise<void> {
  const path = relPath.value;
  if (!path) return;
  error.value = null;
  try {
    const data = await unwrap(window.zz.history.read({ relPath: path, at }));
    preview.value = data.content;
  } catch (caught) {
    error.value = errorText(caught);
    preview.value = '';
  }
}

async function restore(): Promise<void> {
  const path = relPath.value;
  const at = selected.value;
  if (!path || at === null) return;

  if (restoring.value) return;
  restoring.value = true;
  error.value = null;
  try {
    await account.refresh();
    if (!account.status.value.signedIn) {
      accountUi.open();
      return;
    }
    await unwrap(window.zz.history.restore({ relPath: path, at }));
    emit('restored');
    emit('close');
  } catch (caught) {
    error.value = errorText(caught);
    if (caught instanceof UiError && caught.code === 'ZZ_ACCOUNT_SIGNIN_REQUIRED') accountUi.open();
  } finally {
    restoring.value = false;
  }
}

watch(selected, (at) => {
  if (at !== null) void loadPreview(at);
});

onMounted(() => {
  void account.refresh();
  void loadList();
});
</script>

<template>
  <div class="zz-history backdrop" @mousedown.self="emit('close')">
    <div class="dialog">
      <header>
        <h2>{{ t('historyTitle') }}</h2>
        <button class="close" :title="t('historyClose')" @click="emit('close')">×</button>
      </header>

      <p v-if="error" class="error">
        {{ error }}
      </p>

      <div class="body">
        <aside class="list">
          <p v-if="loading" class="empty">
            {{ t('vaultLoading') }}
          </p>
          <p v-else-if="snapshots.length === 0" class="empty">
            {{ t('historyEmpty') }}
          </p>
          <button
            v-for="item in snapshots"
            :key="item.at"
            class="row"
            :class="{ active: selected === item.at }"
            @click="selected = item.at"
          >
            <span class="at">{{ formatAt(item.at) }}</span>
            <span class="size">{{ formatSize(item.size) }}</span>
          </button>
        </aside>

        <section class="preview">
          <pre v-if="preview">{{ preview }}</pre>
          <p v-else class="empty">
            {{ t('historyPickOne') }}
          </p>
        </section>
      </div>

      <footer>
        <p class="hint">
          {{ t(account.status.value.signedIn ? 'historyKeepHint' : 'historySignInHint') }}
        </p>
        <button class="action primary" :disabled="selected === null || restoring" @click="restore">
          {{ t(account.status.value.signedIn ? 'historyRestore' : 'historySignIn') }}
        </button>
      </footer>
    </div>
  </div>
</template>
