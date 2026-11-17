<!--
  法务页面链接（REL-03）。

  链接来自主进程读取的发布配置（`config.release.json` 的 legal 字段），
  没配置时不显示——显示一个 404 的链接比不显示更糟。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';

interface Links {
  home: string;
  privacy: string;
  terms: string;
  refund: string;
}

const links = ref<Links | null>(null);

async function open(url: string): Promise<void> {
  if (url !== '') await window.zz.app.openExternal({ url });
}

onMounted(async () => {
  const result = await window.zz.legal.links({});
  if (result.ok) links.value = result.data;
});
</script>

<template>
  <div v-if="links && (links.privacy || links.terms || links.refund || links.home)" class="legal">
    <button v-if="links.privacy" class="link" @click="open(links.privacy)">
      {{ t('legalPrivacy') }}
    </button>
    <button v-if="links.terms" class="link" @click="open(links.terms)">
      {{ t('legalTerms') }}
    </button>
    <button v-if="links.refund" class="link" @click="open(links.refund)">
      {{ t('legalRefund') }}
    </button>
    <button v-if="links.home" class="link" @click="open(links.home)">
      {{ t('legalHome') }}
    </button>
  </div>
</template>

<style scoped>
.legal {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 12px;
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--zz-accent);
  font-size: 12px;
  cursor: pointer;
}

.link:hover {
  text-decoration: underline;
}
</style>
