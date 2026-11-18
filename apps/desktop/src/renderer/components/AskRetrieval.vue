<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { t } from '../i18n/zh-CN';
import type { AskStage, RetrievalProgress } from '../lib/ask-progress';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{
  progress: RetrievalProgress;
  stage: AskStage | null;
  active: boolean;
  stopped?: boolean;
}>();
const expanded = ref(props.active);
watch(
  () => props.active,
  (active) => (expanded.value = active),
);
const paths = computed(() =>
  [...new Set([...props.progress.selected, ...props.progress.candidates])].slice(0, 5),
);
const heading = computed(() =>
  props.stopped
    ? t('retrievalStopped')
    : !props.active
      ? t('retrievalComplete')
      : props.stage === 'generate'
        ? t('retrievalGenerating')
        : props.stage === 'judge'
          ? t('retrievalJudging')
          : t('retrievalWorking'),
);
const remaining = computed(() => Math.max(0, props.progress.candidateCount - paths.value.length));
</script>
<template>
  <details
    class="live-retrieval"
    :open="expanded"
    @toggle="expanded = ($event.target as HTMLDetailsElement).open"
  >
    <summary :aria-live="active ? 'polite' : 'off'">
      <span class="activity" :class="{ active }" aria-hidden="true" />
      <span>{{ heading }}</span>
      <span v-if="progress.selectedCount" class="count">{{
        t('retrievalSelected', { count: String(progress.selectedCount) })
      }}</span>
      <ZzIcon name="chevron-down" :size="12" />
    </summary>
    <div class="retrieval-trail">
      <p class="trail-count">
        {{ t('retrievalCandidates', { count: String(progress.candidateCount) }) }}
      </p>
      <div v-for="path in paths" :key="path" class="retrieval-file" :title="path">
        <ZzIcon name="file" :size="14" /><span>{{ path.split('/').pop() }}</span>
        <small :class="{ chosen: progress.selected.includes(path) }">{{
          t(progress.selected.includes(path) ? 'retrievalChosen' : 'retrievalCandidate')
        }}</small>
      </div>
      <p v-if="remaining" class="trail-count">
        {{ t('retrievalMore', { count: String(remaining) }) }}
      </p>
    </div>
  </details>
</template>
<style scoped>
.live-retrieval {
  margin: 0 0 20px;
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-sm);
}
summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  cursor: pointer;
  list-style: none;
}
summary::-webkit-details-marker {
  display: none;
}
summary > svg {
  margin-left: auto;
  transition: transform 120ms;
}
details[open] summary > svg {
  transform: rotate(180deg);
}
.count {
  margin-left: auto;
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-xs);
}
.activity {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border: 1px solid var(--zz-brand);
  border-radius: 50%;
  background: var(--zz-bg-selected);
}
.activity.active {
  background: var(--zz-brand);
  box-shadow: 0 0 0 3px var(--zz-bg-selected);
}
.retrieval-trail {
  margin: 7px 0 0 3px;
  padding: 0 0 0 17px;
  border-left: 1px solid var(--zz-border-default);
}
.trail-count {
  margin: 4px 0 8px;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}
.retrieval-file {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 0;
}
.retrieval-file > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.retrieval-file svg {
  flex-shrink: 0;
}
small {
  flex-shrink: 0;
  margin-left: auto;
  padding: 1px 5px;
  border-radius: 3px;
  color: var(--zz-text-tertiary);
  background: var(--zz-bg-canvas);
  font-size: var(--zz-font-xs);
}
small.chosen {
  color: var(--zz-brand);
  background: var(--zz-bg-selected);
}
</style>
