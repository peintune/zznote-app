<!--
  问笔记面板（AI-08）。

  ## 两档模式在界面上必须分得清

  没配 AI 时只能检索，能给出「命中的段落 + 出处」，但**没有回答**。
  这不是降级到「不能用」——把相关段落找出来本身就有价值，用户自己读也能
  得到答案。但如果界面把检索结果包装成「AI 的回答」，那是欺骗。

  所以：
  - `mode === 'search'`：标题写「找到的段落」，不出现「AI」「回答」字样；
  - `mode === 'answer'`：标题写「回答」，带 `[n]` 引用可点。

  ## 引用要能点

  `[1]` 点击跳到对应笔记。行号恒为 0（`CitationSource.line` 的遗留项，
  见 AI-05 的说明），所以只跳文件、不跳行。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { splitAnswer } from '../lib/answer-parts';
import { formatTimings } from '../lib/ask-timings';
import { toAskScope, type ScopeKind } from '../lib/ask-scope';
import { useVaultStore } from '../stores/vault';
import { unwrap } from '../lib/ipc';
import { useAsk } from '../composables/useAsk';
import AskScopeBar from './AskScopeBar.vue';
import ZzIcon from './ZzIcon.vue';

interface Source {
  index: number;
  path: string;
  title: string;
  line: number;
  /** 命中片段（`CitationSource.snippet`）。 */
  snippet: string;
}

interface Hop {
  hop: number;
  terms: string[];
  candidates: number;
  added: number;
}

const props = defineProps<{
  /** 侧栏输入框带来的问题（AI-10）；有值就在挂载后自动提交。 */
  initialQuestion?: string | null;
}>();

const emit = defineEmits<{ close: []; open: [relPath: string, line?: number] }>();

const question = ref(props.initialQuestion ?? '');
const ask = useAsk();
const vault = useVaultStore();
/**
 * 问答范围（AI-12）。默认整个库；打开着笔记时可以收窄到当前文件夹或当前这一篇。
 * 用户在**没有打开笔记**时进来，选项里就只有「整个笔记库」，不会出现发空范围的情况。
 */
const scopeChoice = ref<ScopeKind>('vault');
const includeCode = ref(false);
const configured = ref(false);
const asked = ref(false);
const inputRef = ref<HTMLInputElement | null>(null);

// 展示用的派生值：最终结果回来前，回答区显示流式文字。
const mode = computed(() => ask.result.value?.mode ?? 'search');
const sources = computed<Source[]>(() => ask.result.value?.sources ?? []);
const hops = computed<Hop[]>(() => ask.result.value?.trace.hops ?? []);
const degraded = computed(() => ask.result.value?.degraded ?? false);
const timings = computed(() => ask.result.value?.timings ?? null);
const answer = computed(() => ask.result.value?.answer ?? ask.streamed.value);

/**
 * 标题与实际模式保持一致。
 *
 * `search` 档（未配置 AI 或用户强制检索）**不能出现「回答」字样**——
 * 把检索结果包装成 AI 回答是欺骗。
 *
 * 渲染层不能 import `@zznote/ai`（依赖规则：ai 含密钥与网络逻辑，
 * 不该进渲染进程），所以文案在 i18n 里，而语义由
 * `packages/ai/tests/ask-mode.test.ts` 守着——那份测试断言的是
 * 「search 档不许出现回答」这条规矩本身。
 */
const title = computed(() => {
  /*
    配置了 AI 就写「问笔记」——包括**还没提问**的时候。

    之前的判断是 `mode === 'answer'`，但 `mode` 初始值是 `search`，
    所以配好 AI 后标题仍显示「在笔记里查找」，直到提问一次才变。
    用户配完 AI 回来看到还是「查找」，会以为没生效。
  */
  return configured.value ? t('askTitle') : t('askTitleSearchOnly');
});

/** 提问中、回答还没开始到达时显示的文字。 */
const stageText = computed(() => {
  if (ask.stage.value === 'generate') return t('askStageGenerate');
  // 判定阶段单独说明：这是最容易让人觉得「卡住了」的一段，要告诉用户在等模型。
  if (ask.stage.value === 'judge') return t('askStageJudge');
  return configured.value ? t('askThinkingHint') : t('askSearchingHint');
});

/** 检索过程里的耗时一行（规则见 `lib/ask-timings.ts`）。 */
const timingsText = computed(() => (timings.value ? formatTimings(timings.value, t) : ''));

/** 把回答切成「文字 + 引用」片段（规则与实现见 `lib/answer-parts.ts`）。 */
const answerParts = computed(() => splitAnswer(answer.value, sources.value.length));

async function refreshStatus(): Promise<void> {
  try {
    const status = await unwrap(window.zz.ai.status({}));
    configured.value = status.configured;
  } catch {
    configured.value = false; // 取不到就当未配置：宁可「仅检索」，也不承诺做不到的回答
  }
}

async function submit(): Promise<void> {
  if (question.value.trim() === '' || ask.asking.value) return;
  asked.value = true;
  await ask.submit(question.value, {
    scope: toAskScope(scopeChoice.value, vault.activePath, includeCode.value),
  });
}

/** 点引用：跳到那篇笔记。 */
function openSource(source: Source): void {
  emit('close');
  emit('open', source.path, source.line > 0 ? source.line : undefined);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  void nextTick(() => inputRef.value?.focus());
  /*
    先取到「有没有配 AI」再提交：`submit` 之后标题与提示都按 `configured` 渲染，
    顺序反了会先闪一下「在笔记里查找」再变成「问笔记」。
  */
  void refreshStatus().then(() => {
    if (props.initialQuestion && props.initialQuestion.trim() !== '') void submit();
  });
});

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="backdrop" @mousedown.self="emit('close')">
    <div class="ask" role="dialog" aria-modal="true">
      <header>
        <!--
          标题按模式与配置变化。未配置时**明说**「只检索」，
          不让用户以为得到了 AI 的回答。
        -->
        <!-- 标题看「有没有配 AI」，不看这一次走的档位（AI-08/09）。 -->
        <h2>{{ title }}</h2>
        <button class="close" :title="t('askClose')" @click="emit('close')">
          <ZzIcon name="close" :size="13" />
        </button>
      </header>

      <form class="search" @submit.prevent="submit">
        <input
          ref="inputRef"
          v-model="question"
          :placeholder="t('askPlaceholder')"
          :disabled="ask.asking.value"
          maxlength="2000"
        />
        <!-- 提问中按钮变「停止」：回答慢的时候用户需要一个出口（AI-11）。 -->
        <button v-if="ask.asking.value" type="button" class="stop" @click="ask.cancel()">
          {{ t('askStop') }}
        </button>
        <button v-else type="submit" :disabled="question.trim() === ''">
          {{ t('askSubmit') }}
        </button>
      </form>

      <AskScopeBar
        v-model:scope="scopeChoice"
        v-model:include-code="includeCode"
        :active-path="vault.activePath"
        :disabled="ask.asking.value"
      />

      <p v-if="!configured" class="notice">
        {{ t('askNoAiHint') }}
      </p>

      <div class="body">
        <p v-if="ask.error.value" class="error">
          {{ ask.error.value }}
        </p>

        <!--
          提问中：先说清楚现在在做什么；回答开始流式到达后，直接把文字显示出来。
          流式阶段不渲染引用按钮：证据列表要等最终结果，此时的 `[1` 可能是半截标记。
        -->
        <template v-else-if="ask.asking.value">
          <p v-if="ask.streamed.value === ''" class="empty">
            {{ stageText }}
          </p>
          <template v-else>
            <p class="stage-hint">
              {{ t('askStageGenerate') }}
            </p>
            <p class="answer streaming">
              {{ ask.streamed.value }}
            </p>
          </template>
        </template>

        <template v-else-if="asked">
          <!-- answer 档：带引用的回答 -->
          <template v-if="mode === 'answer'">
            <p v-if="degraded" class="degraded">
              {{ t('askDegraded') }}
            </p>
            <p class="answer">
              <template v-for="(part, index_) in answerParts" :key="index_">
                <span v-if="part.text">{{ part.text }}</span>
                <button
                  v-for="cite in part.cites"
                  :key="`${index_}-${cite}`"
                  class="cite"
                  :title="sources[cite - 1]?.title"
                  @click="sources[cite - 1] && openSource(sources[cite - 1]!)"
                >
                  {{ cite }}
                </button>
              </template>
            </p>
          </template>

          <!-- search 档：只有段落，明确不说「回答」 -->
          <p v-else class="mode-hint">
            {{ t('askSearchOnlyHint', { count: String(sources.length) }) }}
          </p>

          <p v-if="sources.length === 0" class="empty">
            {{ scopeChoice === 'vault' ? t('askNoEvidence') : t('askScopedEmpty') }}
          </p>

          <section v-for="source in sources" :key="source.index" class="source">
            <button class="source-head" @click="openSource(source)">
              <span class="badge">{{ source.index }}</span>
              <span class="source-title">{{ source.title }}</span>
              <span class="source-path">{{ source.path }}</span>
            </button>
            <p class="source-text">{{ source.snippet }}</p>
          </section>

          <!-- 检索过程：默认折叠。它能回答「为什么给了这些段落」 -->
          <details v-if="hops.length > 0" class="trace">
            <summary>{{ t('askTrace') }}</summary>
            <p v-if="timings" class="trace-timings">
              {{ timingsText }}
            </p>
            <ul>
              <li v-for="hop in hops" :key="hop.hop">
                {{
                  t('askTraceHop', { hop: String(hop.hop + 1), terms: hop.terms.join(' ') || '—' })
                }}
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

        <p v-else class="empty">
          <!--
            空态文案要跟着配置变：未配置时说「回答会标注出处」是空头承诺，
            用户提问后只会看到段落，会觉得被误导。
          -->
          {{ configured ? t('askIdle') : t('askIdleSearchOnly') }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped src="../styles/ask-panel.css"></style>
