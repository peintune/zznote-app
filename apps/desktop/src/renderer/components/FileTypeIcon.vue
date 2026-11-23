<script setup lang="ts">
import { computed } from 'vue';

import { fileVisual } from '../lib/file-types';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{ path: string; size?: number }>();
const visual = computed(() => fileVisual(props.path));
</script>

<template>
  <ZzIcon
    :name="visual.icon"
    :size="size"
    :data-file-icon="visual.icon"
    :style="{ color: `var(${visual.colorVar})` }"
  />
</template>
