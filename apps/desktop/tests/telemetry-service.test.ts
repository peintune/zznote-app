/**
 * 遥测主进程接线（PLT-05）。
 *
 * 核心验证三件事：
 * 1. **默认关闭时完全不写盘**（说了关就真的不写）；
 * 2. **上报内容是白名单的**（不泄露路径、标题、正文）；
 * 3. **堆栈脱敏后不含用户路径**。
 */

import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createTelemetry, coldStartMs } from '../src/main/telemetry-service';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-tele-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('默认关闭', () => {
  it('不创建任何文件', () => {
    const dir = tempDir();
    const handle = createTelemetry({ userDataDir: dir, appVersion: '1.0.0' });
    handle.track('app_start', { cold_start_ms: 100 });
    // 关键：说了关闭就真的不写盘，否则用户会觉得「关了还在写」。
    expect(existsSync(path.join(dir, 'telemetry.json'))).toBe(false);
  });

  it('不排队', () => {
    const handle = createTelemetry({ userDataDir: tempDir(), appVersion: '1.0.0' });
    handle.track('app_start', { cold_start_ms: 100 });
    expect(handle.status().queued).toBe(0);
  });
});

describe('开启后', () => {
  it('记录并落盘', () => {
    const dir = tempDir();
    const handle = createTelemetry({
      userDataDir: dir,
      appVersion: '1.0.0',
      initialEnabled: true,
    });
    handle.track('app_start', { cold_start_ms: 100 });
    expect(handle.status().queued).toBe(1);
    expect(existsSync(path.join(dir, 'telemetry.json'))).toBe(true);
  });

  it('落盘内容不含敏感字段', () => {
    const dir = tempDir();
    const handle = createTelemetry({
      userDataDir: dir,
      appVersion: '1.0.0',
      initialEnabled: true,
    });
    handle.track('search', {
      mode: 'quick',
      duration_ms: 12,
      hits: '<100',
      judge_calls: 0,
    });

    const raw = readFileSync(path.join(dir, 'telemetry.json'), 'utf8');
    const parsed = JSON.parse(raw) as { queue: { name: string; props: Record<string, unknown> }[] };
    expect(parsed.queue[0]!.name).toBe('search');
    expect(Object.keys(parsed.queue[0]!.props).sort()).toEqual([
      'duration_ms',
      'hits',
      'judge_calls',
      'mode',
    ]);
  });

  it('切换关闭后清空队列并落盘', () => {
    const dir = tempDir();
    const handle = createTelemetry({
      userDataDir: dir,
      appVersion: '1.0.0',
      initialEnabled: true,
    });
    handle.track('app_start', { cold_start_ms: 1 });
    handle.track('app_start', { cold_start_ms: 2 });
    expect(handle.status().queued).toBe(2);

    handle.setEnabled(false);
    expect(handle.status().queued).toBe(0);

    const parsed = JSON.parse(readFileSync(path.join(dir, 'telemetry.json'), 'utf8')) as {
      queue: unknown[];
    };
    expect(parsed.queue).toEqual([]);
  });

  it('再次开启后恢复记录', () => {
    const handle = createTelemetry({ userDataDir: tempDir(), appVersion: '1.0.0' });
    handle.setEnabled(true);
    handle.track('app_start', { cold_start_ms: 5 });
    expect(handle.status().queued).toBe(1);
  });
});

describe('错误脱敏', () => {
  it('堆栈去掉用户路径', () => {
    const dir = tempDir();
    const handle = createTelemetry({
      userDataDir: dir,
      appVersion: '1.0.0',
      initialEnabled: true,
    });

    const error = new Error('boom');
    // 伪造一个含用户路径的堆栈。
    error.stack = [
      'Error: boom',
      '    at foo (/Users/alice/我的笔记库/app.js:12:5)',
      '    at bar (/Applications/知周.app/main.cjs:88:3)',
    ].join('\n');

    handle.trackError({ code: 'test_error', module: 'test', error });

    const raw = readFileSync(path.join(dir, 'telemetry.json'), 'utf8');
    expect(raw).not.toContain('/Users/alice');
    expect(raw).not.toContain('我的笔记库');
    expect(raw).toContain('app.js:12:5');
  });

  it('非 Error 也能记录', () => {
    const handle = createTelemetry({
      userDataDir: tempDir(),
      appVersion: '1.0.0',
      initialEnabled: true,
    });
    handle.trackError({ code: 'x', module: 'm', error: 'string error' });
    expect(handle.status().queued).toBe(1);
  });
});

describe('上报', () => {
  it('未配置平台时保留待发送数据', async () => {
    const handle = createTelemetry({
      userDataDir: tempDir(),
      appVersion: '1.0.0',
      initialEnabled: true,
    });
    handle.track('app_start', { cold_start_ms: 1 });
    // 未配置 platformConfig 时发送器是「丢弃」，队列应被清空。
    await handle.telemetry.flush();
    expect(handle.status().queued).toBe(1);
  });

  it('配置平台后发出正确请求', async () => {
    const requests: { url: string; body: unknown; headers: Record<string, string> }[] = [];
    const handle = createTelemetry({
      userDataDir: tempDir(),
      appVersion: '2.0.0',
      initialEnabled: true,
      platformConfig: {
        baseUrl: 'https://platform.example.com',
        product: 'zznote',
        appVersion: '2.0.0',
      },
      fetchImpl: async (url, init) => {
        requests.push({
          url,
          body: JSON.parse(String(init.body)),
          headers: init.headers as Record<string, string>,
        });
        return Response.json({ ok: true, inserted: 1 });
      },
    });

    handle.track('export_completed', { format: 'docx' });
    await handle.telemetry.flush();

    expect(requests).toHaveLength(2);
    expect(requests[0]!.url).toBe('https://platform.example.com/zznote/telemetry/register');
    expect(requests[1]!.url).toBe('https://platform.example.com/zznote/telemetry/events');
    expect(requests[0]!.headers['X-App-Version']).toBe('2.0.0');
    expect((requests[1]!.body as { events: { event_name: string }[] }).events[0]!.event_name).toBe(
      'export_completed',
    );
  });

  it('4xx 与 5xx 均保留未确认的队列', async () => {
    let status = 400;
    const handle = createTelemetry({
      userDataDir: tempDir(),
      appVersion: '1.0.0',
      initialEnabled: true,
      platformConfig: { baseUrl: 'https://p.example.com', product: 'zznote', appVersion: '1.0.0' },
      fetchImpl: async () => new Response('{}', { status }),
    });
    handle.track('app_start', { cold_start_ms: 1 });

    await handle.telemetry.flush();
    // 4xx 说明请求本身有问题，重试无意义。
    expect(handle.status().queued).toBe(1);

    status = 500;
    handle.track('app_start', { cold_start_ms: 1 });
    await handle.telemetry.flush();
    // 5xx 保留，下个退避周期重试。
    expect(handle.status().queued).toBe(2);
  });
});

describe('冷启动耗时', () => {
  it('返回非负数', () => {
    const value = coldStartMs();
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
  });
});
