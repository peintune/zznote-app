<script setup lang="ts">
import { computed } from 'vue';

import type { ConversationMessage } from '../composables/useConversation';
import { t } from '../i18n/zh-CN';
import { splitAnswer } from '../lib/answer-parts';
import { formatTimings } from '../lib/ask-timings';

const props = defineProps<{ message: ConversationMessage; scoped: boolean }>();
const emit = defineEmits<{ open: [relPath: string, line?: number] }>();
const sources = computed(() => props.message.sources ?? []);
const meta = computed(() => props.message.meta);
const hops = computed(() => meta.value?.trace?.hops ?? []);
const timings = computed(() => meta.value?.timings);
const parts = computed(() => splitAnswer(props.message.content, sources.value.length));

function openSource(source: (typeof sources.value)[number] | undefined): void {
  if (source) emit('open', source.path, source.line > 0 ? source.line : undefined);
}
</script>

<template>
  <article
    class="reply"
    :data-status="message.status"
  >
    <template v-if="message.status !== 'done'">
      <p
        v-if="message.status === 'cancelled' && message.content"
        class="answer partial"
      >
        {{ message.content }}
      </p>
      <p class="mode-hint">
        {{ message.status === 'cancelled' ? t('convCancelled') : t('convFailed') }}
      </p>
    </template>
    <template v-else>
      <template v-if="meta?.mode === 'answer'">
        <p
          v-if="meta.degraded"
          class="degraded"
        >
          {{ t('askDegraded') }}
        </p>
        <p class="answer">
          <template
            v-for="(part, index) in parts"
            :key="index"
          >
            <span v-if="part.text">{{ part.text }}</span>
            <button
              v-for="(cite, citeIndex) in part.cites"
              :key="citeIndex"
              type="button"
              class="cite"
              :title="sources[cite - 1]?.title"
              :aria-label="sources[cite - 1]?.title"
              @click="openSource(sources[cite - 1])"
            >
              {{ cite }}
            </button>
          </template>
        </p>
      </template>
      <p
        v-else
        class="mode-hint"
      >
        {{ t('askSearchOnlyHint', { count: String(sources.length) }) }}
      </p>

      <p
        v-if="sources.length === 0"
        class="mode-hint"
      >
        {{ scoped ? t('askScopedEmpty') : t('askNoEvidence') }}
      </p>

      <section
        v-for="source in sources"
        :key="source.index"
        class="source"
      >
        <button
          type="button"
          class="source-head"
          @click="openSource(source)"
        >
          <span class="badge">{{ source.index }}</span>
          <span class="source-title">{{ source.title }}</span>
          <span
            class="source-path"
            :title="source.path"
          >{{ source.path }}</span>
        </button>
        <p class="source-text">
          {{ source.snippet }}
        </p>
      </section>

      <details
        v-if="hops.length || timings || meta?.rewritten"
        class="trace"
      >
        <summary>{{ t('askTrace') }}</summary>
        <p
          v-if="timings"
          class="trace-timings"
        >
          {{ formatTimings(timings, t) }}
        </p>
        <p
          v-if="meta?.rewritten"
          class="trace-timings"
        >
          {{ t('convRewritten', { question: meta.rewritten }) }}
        </p>
        <ul v-if="hops.length">
          <li
            v-for="hop in hops"
            :key="hop.hop"
          >
            {{ t('askTraceHop', { hop: String(hop.hop + 1), terms: hop.terms.join(' ') || '—' }) }}
            <span class="trace-count">
              {{
                t('askTraceCount', {
                  candidates: String(hop.candidates),
                  added: String(hop.added),
                })
              }}
            </span>
          </li>
        </ul>
      </details>
    </template>
  </article>
</template>

<style scoped src="../styles/ask-reply.css"></style>
