<!--
  导入向导（IMP-01）。

  四步：选来源 → 选目标 → 预览计划 → 执行与报告。
  状态全在 `useImportWizard` 里，这里只渲染，便于单测与复用。

  为什么用「覆盖式弹层」而不是独立页面：导入是打断性的一次性操作，
  用户做完就回到笔记，不需要一个能常驻的路由。
-->
<script setup lang="ts">
import { onMounted } from 'vue';

import { useImportWizard } from '../composables/useImportWizard';
import { t } from '../i18n/zh-CN';
import { formatSize } from '../lib/viewers';
import ZzIcon from './ZzIcon.vue';
// 样式外置（见 styles/import-wizard.css 顶部说明）。
import '../styles/import-wizard.css';
import ImportReport from './ImportReport.vue';

const emit = defineEmits<{ close: [] }>();

const wizard = useImportWizard();

onMounted(() => void wizard.load());

const STEPS = ['source', 'target', 'preview', 'report'] as const;

function stepIndex(step: string): number {
  // running 与 report 共用「报告」这一步的高亮。
  const normalized = step === 'running' ? 'report' : step;
  const index = STEPS.indexOf(normalized as (typeof STEPS)[number]);
  return index < 0 ? 0 : index;
}

function onClose(): void {
  wizard.close();
  emit('close');
}
</script>

<template>
  <div class="zz-import backdrop" @mousedown.self="onClose">
    <div class="dialog">
      <header>
        <h2>{{ t('importTitle') }}</h2>
        <div class="steps">
          <span
            v-for="(step, index) in STEPS"
            :key="step"
            class="step"
            :class="{ active: stepIndex(wizard.step.value) === index }"
          >
            {{ stepIndex(wizard.step.value) > index ? '✓' : index + 1 }}
          </span>
        </div>
        <button class="close" :title="t('commonCancel')" @click="onClose">
          <ZzIcon name="close" :size="14" />
        </button>
      </header>

      <p v-if="wizard.error.value" class="error">
        {{ wizard.error.value }}
      </p>

      <!-- 第一步：选来源 -->
      <section v-if="wizard.step.value === 'source'" class="body">
        <div class="importers">
          <button
            v-for="item in wizard.importers.value"
            :key="item.id"
            class="importer"
            :class="{ active: wizard.importerId.value === item.id }"
            @click="wizard.importerId.value = item.id"
          >
            <span class="importer-label">
              {{ item.label }}
              <span v-if="item.pro" class="pro">Pro</span>
            </span>
            <span class="importer-desc">{{ item.description }}</span>
          </button>
        </div>

        <div class="field">
          <span class="field-label">{{ t('importSourceDir') }}</span>
          <div class="picker">
            <p class="path" :class="{ empty: !wizard.sourceDir.value }">
              {{ wizard.sourceDir.value || t('importSourceEmpty') }}
            </p>
            <button class="ghost" @click="wizard.pickSource()">选择…</button>
          </div>
        </div>
      </section>

      <!-- 第二步：选目标 -->
      <section v-else-if="wizard.step.value === 'target'" class="body">
        <label class="field">
          <span class="field-label">{{ t('importTargetDir') }}</span>
          <input v-model="wizard.targetDir.value" class="input" spellcheck="false" />
        </label>

        <div class="field">
          <span class="field-label">{{ t('importConflict') }}</span>
          <div class="radios">
            <label v-for="policy in ['skip', 'rename', 'overwrite'] as const" :key="policy">
              <input v-model="wizard.onConflict.value" type="radio" :value="policy" />
              {{
                t(
                  policy === 'skip'
                    ? 'importConflictSkip'
                    : policy === 'rename'
                      ? 'importConflictRename'
                      : 'importConflictOverwrite',
                )
              }}
            </label>
          </div>
        </div>
      </section>

      <!-- 第三步：预览计划 -->
      <section v-else-if="wizard.step.value === 'preview'" class="body">
        <template v-if="wizard.plan.value">
          <div class="summary">
            <span>{{ t('importNotes', { count: wizard.plan.value.stats.notes }) }}</span>
            <span>{{
              t('importAttachments', { count: wizard.plan.value.stats.attachments })
            }}</span>
            <span>{{ formatSize(wizard.plan.value.stats.bytes) }}</span>
            <span v-if="wizard.plan.value.stats.conflicts > 0" class="warn">
              {{ t('importConflicts', { count: wizard.plan.value.stats.conflicts }) }}
            </span>
          </div>

          <p class="target">→ {{ wizard.plan.value.targetDir }}</p>

          <div class="items">
            <p
              v-for="(item, index) in wizard.plan.value.items.slice(0, 200)"
              :key="index"
              class="item"
            >
              <span class="kind" :class="item.kind">{{ item.kind === 'note' ? 'M' : 'A' }}</span>
              <span class="item-source">{{ item.source }}</span>
              <span v-if="item.conflict" class="conflict">重名</span>
            </p>
            <p v-if="wizard.plan.value.items.length > 200" class="more">
              仅显示前 200 项（共 {{ wizard.plan.value.items.length }} 项）
            </p>
          </div>

          <div v-if="wizard.plan.value.warnings.length > 0" class="warnings">
            <p class="list-title">
              {{ t('importWarnings', { count: wizard.plan.value.warnings.length }) }}
            </p>
            <ul>
              <li v-for="(warning, index) in wizard.plan.value.warnings.slice(0, 50)" :key="index">
                {{ warning }}
              </li>
            </ul>
          </div>
        </template>
      </section>

      <!-- 第四步：执行与报告 -->
      <section v-else-if="wizard.step.value === 'running'" class="body centered">
        <p class="running">
          {{ t('importRunning') }}
        </p>
        <p class="hint">
          {{ t('importItems', { count: wizard.plan.value?.items.length ?? 0 }) }}
        </p>
      </section>

      <ImportReport
        v-else-if="wizard.step.value === 'report' && wizard.report.value"
        :report="wizard.report.value"
        @export="wizard.exportReport()"
        @close="onClose"
      />

      <footer v-if="wizard.step.value !== 'report' && wizard.step.value !== 'running'">
        <button v-if="wizard.step.value !== 'source'" class="ghost" @click="wizard.back()">
          {{ t('importBack') }}
        </button>
        <span class="spacer" />
        <button
          v-if="wizard.step.value === 'preview'"
          class="primary"
          :disabled="wizard.busy.value"
          @click="wizard.run()"
        >
          {{ t('importRun') }}
        </button>
        <button
          v-else
          class="primary"
          :disabled="!wizard.canNext.value || wizard.busy.value"
          @click="wizard.next()"
        >
          {{ t('importNext') }}
        </button>
      </footer>
    </div>
  </div>
</template>
