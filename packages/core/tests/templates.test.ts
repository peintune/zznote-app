/**
 * 模板变量与每日笔记路径（ED-06）。
 *
 * 重点验三件容易出错的事：
 * 1. `{{cursor}}` 的偏移（决定新建笔记后光标落点）；
 * 2. 未知变量**原样保留**（不静默清空）；
 * 3. 日期用**本地时区**（UTC 会让「今天的日记」在晚上 8 点后跳到明天）。
 */

import { describe, expect, it } from 'vitest';

import {
  dailyNotePath,
  formatDate,
  formatDateTime,
  formatTime,
  hasTemplateVariables,
  inboxPath,
  renderTemplate,
} from '../src/templates';

// 用固定日期，避免测试随时区/运行时间漂移。
const NOW = new Date(2026, 10, 15, 9, 5); // 2026-11-15 09:05 本地时间

describe('时间格式化', () => {
  it('日期两位补零', () => {
    expect(formatDate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(formatDate(NOW)).toBe('2026-11-15');
  });

  it('时间是 HH:mm', () => {
    expect(formatTime(NOW)).toBe('09:05');
    expect(formatTime(new Date(2026, 10, 15, 23, 59))).toBe('23:59');
  });

  it('日期时间用空格分隔', () => {
    expect(formatDateTime(NOW)).toBe('2026-11-15 09:05');
  });

  it('用本地时区而不是 UTC', () => {
    // 本地 23:30 在 UTC 里可能是第二天；断言本地日期不变。
    const late = new Date(2026, 10, 15, 23, 30);
    expect(formatDate(late)).toBe('2026-11-15');
  });
});

describe('renderTemplate', () => {
  const context = { now: NOW, title: '我的笔记' };

  it('替换 date / time / title', () => {
    const result = renderTemplate('# {{title}}\n\n创建于 {{date}} {{time}}', context);
    expect(result.content).toBe('# 我的笔记\n\n创建于 2026-11-15 09:05');
  });

  it('cursor 替换成空串并返回偏移', () => {
    const result = renderTemplate('# {{title}}\n\n{{cursor}}\n正文', context);
    expect(result.content).toBe('# 我的笔记\n\n\n正文');
    // `# 我的笔记\n\n` 是 8 个字符（`#`、空格、4 个中文、`\n`、`\n`）。
    expect(result.cursor).toBe(8);
  });

  it('没有 cursor 时返回 null', () => {
    expect(renderTemplate('纯模板', context).cursor).toBeNull();
  });

  it('cursor 允许内部空格', () => {
    const result = renderTemplate('甲{{ cursor }}乙', context);
    expect(result.content).toBe('甲乙');
    expect(result.cursor).toBe(1);
  });

  it('未知变量原样保留（不静默清空）', () => {
    const result = renderTemplate('{{unknown}} 与 {{date}}', context);
    expect(result.content).toBe('{{unknown}} 与 2026-11-15');
  });

  it('date 的常用变体', () => {
    const result = renderTemplate('{{year}}/{{month}}/{{day}}', context);
    expect(result.content).toBe('2026/11/15');
  });

  it('没有变量时原样返回', () => {
    expect(renderTemplate('没有变量的正文', context).content).toBe('没有变量的正文');
  });

  it('空模板', () => {
    const result = renderTemplate('', context);
    expect(result.content).toBe('');
    expect(result.cursor).toBeNull();
  });
});

describe('hasTemplateVariables', () => {
  it('识别变量与 cursor', () => {
    expect(hasTemplateVariables('{{date}}')).toBe(true);
    expect(hasTemplateVariables('{{ cursor }}')).toBe(true);
    expect(hasTemplateVariables('普通文本')).toBe(false);
  });

  it('连续调用结果一致（正则 lastIndex 不残留）', () => {
    const text = '{{date}}';
    expect(hasTemplateVariables(text)).toBe(true);
    expect(hasTemplateVariables(text)).toBe(true);
  });
});

describe('路径', () => {
  it('每日笔记默认 日记/YYYY/YYYY-MM-DD.md', () => {
    expect(dailyNotePath(NOW)).toBe('日记/2026/2026-11-15.md');
  });

  it('每日笔记可换目录', () => {
    expect(dailyNotePath(NOW, { folder: 'Daily' })).toBe('Daily/2026/2026-11-15.md');
  });

  it('收集箱按天一个文件', () => {
    expect(inboxPath(NOW)).toBe('收集箱/2026-11-15.md');
    expect(inboxPath(NOW, { folder: 'Inbox' })).toBe('Inbox/2026-11-15.md');
  });
});
