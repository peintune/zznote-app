/** 首次启动说明的显示规则与文案（UI-10）。 */

import { describe, expect, it } from 'vitest';

import { firstRunMessages } from '../src/renderer/i18n/zh-CN-firstrun';
import {
  shouldAskTelemetry,
  TELEMETRY_NOT_SENT,
  TELEMETRY_SENT,
} from '../src/renderer/lib/first-run';

describe('shouldAskTelemetry', () => {
  it('没选过才问', () => {
    expect(shouldAskTelemetry({ enabled: false, decided: false })).toBe(true);
  });

  it.each([[{ enabled: false, decided: true }], [{ enabled: true, decided: true }]])(
    '选过（%o）就不再问',
    (status) => {
      expect(shouldAskTelemetry(status)).toBe(false);
    },
  );

  it('读不到状态时不问：宁可这次不问，也不要在出错时反复弹', () => {
    expect(shouldAskTelemetry(null)).toBe(false);
  });
});

describe('说明文案', () => {
  const all = (Object.values(firstRunMessages) as string[]).join('\n');

  it('「发送什么」「不发送什么」的每一条都有文案', () => {
    for (const key of [...TELEMETRY_SENT, ...TELEMETRY_NOT_SENT]) {
      expect(firstRunMessages[key], key).toBeTruthy();
    }
  });

  it('没有在说明里承诺做不到的事：不出现「完全匿名」「绝对」「永不」', () => {
    for (const word of ['完全匿名', '绝对', '永不', '100%']) {
      expect(all, word).not.toContain(word);
    }
  });

  it('明确说了默认不发送且不选也能用全部功能', () => {
    expect(firstRunMessages.telemetryFirstLead).toContain('不选也能正常使用全部功能');
  });

  it('不发送的内容覆盖：笔记内容与标题、文件名与路径、搜索词与 AI 问答', () => {
    const notSent = TELEMETRY_NOT_SENT.map((key) => firstRunMessages[key]).join('\n');
    for (const needle of ['内容', '标题', '文件名', '路径', '搜索', 'AI']) {
      expect(notSent, needle).toContain(needle);
    }
  });
});
