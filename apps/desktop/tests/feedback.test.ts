/**
 * 反馈与安装标识的核心测试（REL-04）。
 *
 * 重点：**幂等键让重试不产生重复反馈**、安装标识不是设备指纹、
 * 诊断信息不含任何用户内容。
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { formatDiagnostics, newRequestId, validateFeedback } from '@zznote/platform';

import { installationId } from '../src/main/installation-id';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-inst-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('反馈内容校验', () => {
  it('空内容被拒', () => {
    expect(validateFeedback({ type: 'bug', content: '   ' })).toContain('请填写');
  });

  it('超长内容被拒', () => {
    expect(validateFeedback({ type: 'bug', content: 'x'.repeat(10_001) })).toContain('10,000');
  });

  it('非法类型被拒', () => {
    expect(validateFeedback({ type: 'spam', content: 'x' })).toContain('类型');
  });

  it('邮箱可留空，填了必须合法', () => {
    expect(validateFeedback({ type: 'bug', content: 'x', email: '' })).toBe('');
    expect(validateFeedback({ type: 'bug', content: 'x', email: 'a@b.com' })).toBe('');
    expect(validateFeedback({ type: 'bug', content: 'x', email: 'bad' })).toContain('邮箱');
  });

  it('四种类型都接受（与服务端枚举一致）', () => {
    for (const type of ['bug', 'feature', 'praise', 'other']) {
      expect(validateFeedback({ type, content: 'x' }), type).toBe('');
    }
  });
});

describe('幂等键', () => {
  it('每次调用生成不同的 UUID', () => {
    const first = newRequestId();
    const second = newRequestId();
    expect(first).toMatch(/^[a-f0-9-]{36}$/);
    expect(first).not.toBe(second);
  });
});

describe('诊断信息', () => {
  it('只含版本与系统，不含任何用户内容', () => {
    const text = formatDiagnostics({
      appVersion: '1.2.3',
      platform: 'darwin',
      arch: 'arm64',
      osVersion: '25.0.0',
    });
    expect(text).toContain('1.2.3');
    expect(text).toContain('darwin arm64');
    // 不含路径、用户名、笔记内容。
    expect(text).not.toContain('Users');
    expect(text).not.toContain('/');
  });
});

describe('安装标识', () => {
  it('首次生成 UUID 并落盘', () => {
    const dir = tempDir();
    const id = installationId(dir);
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
    expect(readFileSync(path.join(dir, 'installation-id'), 'utf8')).toBe(id);
  });

  it('第二次读取返回同一个值（重启后不变）', () => {
    const dir = tempDir();
    const first = installationId(dir);
    expect(installationId(dir)).toBe(first);
  });

  it('文件内容损坏时重新生成（不带着畸形 id 让反馈全失败）', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'installation-id'), 'not-a-uuid');
    const id = installationId(dir);
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(id).not.toBe('not-a-uuid');
  });

  it('目录不存在时自动创建', () => {
    const dir = path.join(tempDir(), 'nested', 'userData');
    expect(installationId(dir)).toMatch(/^[a-f0-9-]{36}$/);
  });

  it('不是设备指纹：不读硬件、不含机器信息', () => {
    // 同一台机器上不同目录 → 不同 id（说明它只依赖文件，不依赖硬件）。
    const a = installationId(tempDir());
    const b = installationId(tempDir());
    expect(a).not.toBe(b);
  });
});
