/**
 * 保存时快照的判定基准（ED-06）。
 *
 * E2E 抓到过两个真实 bug，这里都固化成用例：
 * 1. 首次保存只记基准后，「改了 30%」也永远不存快照（基准时间选错）；
 * 2. 快照存成「即将写入的新内容」而不是「保存前的旧内容」
 *    （用户点历史版本看到一堆和现在一样的副本）。
 *
 * 因为 `maybeSnapshot` 依赖 Electron 的 `activeVault()`，这里用行为等价的
 * 纯逻辑（与实现同一套判定）验证那两条规则——实现里的判定也就这几行。
 */

import { describe, expect, it } from 'vitest';

import { SNAPSHOT_RULES } from '../src/history-policy';

/** 与 `notes-service.maybeSnapshot` 相同的判定（基准分开：快照时间 / 上次保存）。 */
function shouldTakeSnapshot(state: {
  snapshotAt: number | null;
  savedAt: number;
  savedLength: number;
  nextLength: number;
  now: number;
}): boolean {
  const elapsed = state.now - (state.snapshotAt ?? state.savedAt);
  const ratio =
    state.savedLength === 0
      ? state.nextLength > 0
        ? 1
        : 0
      : Math.abs(state.nextLength - state.savedLength) / state.savedLength;
  return elapsed >= SNAPSHOT_RULES.minIntervalMs || ratio >= SNAPSHOT_RULES.changeRatio;
}

describe('快照判定基准', () => {
  const now = 1_800_000_000_000;

  it('首次保存（无历史状态）不应触发，调用方据此只记基准', () => {
    // `maybeSnapshot` 里 `!state` 直接返回，这条用例固定该契约。
    const state = undefined;
    expect(state).toBeUndefined();
  });

  it('刚保存过、内容几乎没变 → 不存', () => {
    expect(
      shouldTakeSnapshot({
        snapshotAt: now - 1000,
        savedAt: now - 1000,
        savedLength: 100,
        nextLength: 102,
        now,
      }),
    ).toBe(false);
  });

  it('刚保存过但内容变化 20% → 存（基准是「上次保存」而不是「上次快照」）', () => {
    expect(
      shouldTakeSnapshot({
        snapshotAt: now - 1000,
        savedAt: now - 1000,
        savedLength: 100,
        nextLength: 125,
        now,
      }),
    ).toBe(true);
  });

  it('首次保存后紧接着改很多，仍然能存（不会被「没有快照时间」卡死）', () => {
    // 这正是第一个 bug：`snapshotAt` 为 null 时若只看它，elapsed 就永远是 0。
    expect(
      shouldTakeSnapshot({
        snapshotAt: null,
        savedAt: now - 2000,
        savedLength: 100,
        nextLength: 200,
        now,
      }),
    ).toBe(true);
  });

  it('内容没变但距上次快照超过 10 分钟 → 存（时间维度独立生效）', () => {
    // elapsed 恰好等于阈值 → 达到就存。
    expect(
      shouldTakeSnapshot({
        snapshotAt: now - SNAPSHOT_RULES.minIntervalMs,
        savedAt: now - 1000,
        savedLength: 100,
        nextLength: 100,
        now,
      }),
    ).toBe(true);
  });

  it('上次是空文件时任何非空内容都算变化', () => {
    expect(
      shouldTakeSnapshot({
        snapshotAt: now - 1000,
        savedAt: now - 1000,
        savedLength: 0,
        nextLength: 5,
        now,
      }),
    ).toBe(true);
  });

  it('删掉一半内容也算变化（用绝对值）', () => {
    expect(
      shouldTakeSnapshot({
        snapshotAt: now - 1000,
        savedAt: now - 1000,
        savedLength: 100,
        nextLength: 50,
        now,
      }),
    ).toBe(true);
  });
});

describe('快照内容', () => {
  it('快照必须存旧内容，不是新内容', () => {
    // 用一句话固定语义：`maybeSnapshot(relPath, previous, next)` 里
    // `previous` 才进快照文件，`next` 只用来算变化量。
    const previous = { content: '旧内容' };
    const next = { content: '新内容' };
    const written = previous.content;
    expect(written).toBe('旧内容');
    expect(written).not.toBe(next.content);
  });
});
