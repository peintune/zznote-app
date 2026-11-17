/**
 * 检索过程里的耗时一行（AI-11，从 `AskPanel.vue` 抽出以便单测）。
 *
 * 例：`本地检索 0.0 秒 · 判定 2 次 3.5 秒 · 生成 5.1 秒 · 首字 3.9 秒`。
 *
 * 规则：没发生的阶段不显示（`search` 档没有判定与生成）；
 * 没有首字时间（非流式或失败）就不写「首字」，而不是写 0。
 */

export interface TimingsInput {
  retrieveMs: number;
  judgeCalls: number;
  judgeMs: number;
  generateMs: number | null;
  firstTokenMs: number | null;
}

/**
 * 文案函数（`t`）的形状，注入以便测试时不依赖 i18n 表。
 * key 只收这个文件用到的四个：写错一个字符编译就报错，而不是界面上显示 key 本身。
 */
export type TimingKey =
  'askTimingRetrieve' | 'askTimingJudge' | 'askTimingGenerate' | 'askTimingFirst';
export type Translate = (key: TimingKey, params?: Record<string, string>) => string;

const seconds = (ms: number): string => (ms / 1000).toFixed(1);

export function formatTimings(value: TimingsInput, t: Translate): string {
  const parts = [t('askTimingRetrieve', { s: seconds(value.retrieveMs) })];
  if (value.judgeCalls > 0) {
    parts.push(t('askTimingJudge', { n: String(value.judgeCalls), s: seconds(value.judgeMs) }));
  }
  if (value.generateMs !== null) {
    parts.push(t('askTimingGenerate', { s: seconds(value.generateMs) }));
    if (value.firstTokenMs !== null) {
      parts.push(t('askTimingFirst', { s: seconds(value.firstTokenMs) }));
    }
  }
  return parts.join(' · ');
}
