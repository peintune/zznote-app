/**
 * 遥测偏好文件的三种状态与首次启动判断（UI-10）。
 *
 * 核心：「没选过」与「选了不发送」必须能区分，且没选过时遥测一律关闭。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  isTelemetryDecided,
  readTelemetryChoice,
  readTelemetryEnabled,
  writeTelemetryChoice,
} from '../src/main/telemetry-pref';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const file = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-tpref-'));
  dirs.push(dir);
  return path.join(dir, 'telemetry-enabled.json');
};

describe('三种状态', () => {
  it('文件不存在：没选过，且不开启', () => {
    expect(readTelemetryChoice(file())).toEqual({ decided: false, enabled: false });
  });

  it('选了不发送（enabled:false）：选过，不开启——与「没选过」可区分', () => {
    const f = file();
    writeTelemetryChoice(f, false);
    expect(readTelemetryChoice(f)).toEqual({ decided: true, enabled: false });
  });

  it('选了发送：选过，开启', () => {
    const f = file();
    writeTelemetryChoice(f, true);
    expect(readTelemetryChoice(f)).toEqual({ decided: true, enabled: true });
  });

  it.each([
    ['空文件', ''],
    ['坏 JSON', '{nope'],
    ['写到一半的 JSON', '{"enabled":'],
    ['没有 enabled 字段', '{}'],
    ['字符串 "true"', '{"enabled":"true"}'],
    ['数字 1', '{"enabled":1}'],
    ['null', 'null'],
    ['数组', '[true]'],
  ])('%s：当作没选过，且不开启（不把坏文件当成同意）', (_name, content) => {
    const f = file();
    writeFileSync(f, content);
    expect(readTelemetryChoice(f)).toEqual({ decided: false, enabled: false });
    expect(readTelemetryEnabled(f)).toBe(false);
  });

  it('文件位置是个目录：读不出来，没选过且不开启', () => {
    const f = file();
    mkdirSync(f);
    expect(readTelemetryChoice(f)).toEqual({ decided: false, enabled: false });
  });
});

describe('writeTelemetryChoice', () => {
  it('写成功返回 true，不留 .tmp', () => {
    const f = file();
    expect(writeTelemetryChoice(f, true)).toBe(true);
    expect(() => readFileSync(`${f}.tmp`)).toThrow();
  });

  it('写不进去返回 false，而不是抛', () => {
    expect(writeTelemetryChoice('/nonexistent-dir-zz/t.json', true)).toBe(false);
  });

  it('目标位置被目录占着时返回 false，且不会因此变成「选过」', () => {
    const f = file();
    mkdirSync(f);
    expect(writeTelemetryChoice(f, true)).toBe(false);
    expect(readTelemetryChoice(f).decided).toBe(false);
  });
});

describe('isTelemetryDecided：测试环境默认当作选过，生产不受影响', () => {
  it('E2E 默认视为选过（否则每个测试都被对话框挡住）', () => {
    expect(isTelemetryDecided(file(), { ZZNOTE_E2E: '1' })).toBe(true);
  });

  it('E2E 里专门测对话框时可以打开', () => {
    expect(isTelemetryDecided(file(), { ZZNOTE_E2E: '1', ZZNOTE_E2E_FIRST_RUN: '1' })).toBe(false);
  });

  it('生产环境：只看文件；设 FIRST_RUN 也不改变（它只在 E2E 下有意义）', () => {
    const f = file();
    expect(isTelemetryDecided(f, {})).toBe(false);
    expect(isTelemetryDecided(f, { ZZNOTE_E2E_FIRST_RUN: '1' })).toBe(false);
    writeTelemetryChoice(f, false);
    expect(isTelemetryDecided(f, {})).toBe(true);
    expect(isTelemetryDecided(f, { ZZNOTE_E2E_FIRST_RUN: '0' })).toBe(true);
  });

  it('生产环境里不能靠设置 ZZNOTE_E2E 之外的变量绕过询问', () => {
    expect(isTelemetryDecided(file(), { ZZNOTE_E2E: '0' })).toBe(false);
  });
});
