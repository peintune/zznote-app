/**
 * 更新服务的核心测试（REL-02）。
 *
 * 重点：失败静默、手动检查冷却、状态不可变（`current()` 返回副本）。
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';

// `update-service` 依赖 electron 的 `app.getVersion()`，测试里替身。
vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.0' },
}));

const checkUpdate = vi.fn();
vi.mock('@zznote/platform', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@zznote/platform');
  return {
    ...actual,
    PlatformClient: class {
      checkUpdate = checkUpdate;
    },
  };
});

const { UpdateService } = await import('../src/main/update-service');

beforeEach(() => {
  checkUpdate.mockReset();
});

describe('更新服务', () => {
  it('有新版本时更新状态', async () => {
    checkUpdate.mockResolvedValue({
      version: '1.1.0',
      pubDate: '2026-01-01',
      notes: '修了问题',
      platforms: {
        [`${process.platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`]:
          { url: 'https://example.com/a.dmg' },
      },
    });

    const service = new UpdateService();
    const status = await service.check();
    // 平台标识可能与本机不匹配（CI 是 linux），此时 target 为 null 但 available 仍为 true。
    expect(status.available).toBe(true);
    expect(status.version).toBe('1.1.0');
    expect(status.checkedAt).toBeGreaterThan(0);
    expect(status.error).toBe('');
  });

  it('没有新版本时不报告更新', async () => {
    checkUpdate.mockResolvedValue({
      version: '1.0.0',
      pubDate: '',
      notes: '',
      platforms: {},
    });
    const service = new UpdateService();
    const status = await service.check();
    expect(status.available).toBe(false);
    expect(status.version).toBe('');
  });

  it('拿不到更新信息时静默记错误，不抛异常', async () => {
    checkUpdate.mockResolvedValue(null);
    const service = new UpdateService();
    const status = await service.check();
    expect(status.available).toBe(false);
    expect(status.error).toContain('无法检查');
  });

  it('checkUpdate 抛异常时也静默', async () => {
    checkUpdate.mockRejectedValue(new Error('网络炸了'));
    const service = new UpdateService();
    const status = await service.check();
    expect(status.available).toBe(false);
    expect(status.error).toContain('网络炸了');
  });

  it('手动检查有冷却：连点不重复请求', async () => {
    checkUpdate.mockResolvedValue({ version: '1.0.0', pubDate: '', notes: '', platforms: {} });
    const service = new UpdateService();
    await service.check(true);
    expect(checkUpdate).toHaveBeenCalledTimes(1);
    // 立刻再手动检查：命中冷却，直接返回上次结果。
    await service.check(true);
    expect(checkUpdate).toHaveBeenCalledTimes(1);
  });

  it('自动检查不受手动冷却限制', async () => {
    checkUpdate.mockResolvedValue({ version: '1.0.0', pubDate: '', notes: '', platforms: {} });
    const service = new UpdateService();
    await service.check(true);
    await service.check(); // 自动
    expect(checkUpdate).toHaveBeenCalledTimes(2);
  });

  it('current() 返回副本，外部改动不影响内部状态', async () => {
    checkUpdate.mockResolvedValue({ version: '1.0.0', pubDate: '', notes: '', platforms: {} });
    const service = new UpdateService();
    await service.check();
    const snapshot = service.current();
    snapshot.version = '9.9.9';
    expect(service.current().version).toBe('');
  });

  it('stop() 后不再触发检查（幂等）', () => {
    const service = new UpdateService();
    service.start();
    service.stop();
    service.stop(); // 重复调用不报错
    expect(checkUpdate).not.toHaveBeenCalled();
  });
});
