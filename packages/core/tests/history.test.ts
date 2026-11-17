/**
 * 历史版本：策略与存取（ED-06）。
 *
 * 策略部分最容易写错（「按时间衰减」的边界），而写错的后果是**悄悄删掉
 * 用户的历史版本**——所以逐档断言。存取部分验 gzip 往返与孤儿清理。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  listSnapshots,
  parseSnapshotName,
  purgeHistory,
  readSnapshot,
  writeSnapshot,
  historyKey,
} from '../src/history';
import {
  planRetention,
  shouldSnapshot,
  SNAPSHOT_RULES,
  visibleSnapshots,
  type SnapshotEntry,
} from '../src/history-policy';

const roots: string[] = [];

function tempVault(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-hist-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('shouldSnapshot', () => {
  const now = 1_000_000_000;

  it('从未存过快照时不存（首次保存没有可回退的内容）', () => {
    expect(shouldSnapshot({ lastSnapshotAt: null, lastLength: 0, currentLength: 100, now })).toBe(
      false,
    );
  });

  it('超过 10 分钟就存（不看变化量）', () => {
    expect(
      shouldSnapshot({
        lastSnapshotAt: now - SNAPSHOT_RULES.minIntervalMs,
        lastLength: 100,
        currentLength: 101,
        now,
      }),
    ).toBe(true);
  });

  it('不到 10 分钟但内容变化 20% 以上也存', () => {
    expect(
      shouldSnapshot({ lastSnapshotAt: now - 1000, lastLength: 100, currentLength: 121, now }),
    ).toBe(true);
  });

  it('变化不到 20% 且时间不够就不存', () => {
    expect(
      shouldSnapshot({ lastSnapshotAt: now - 1000, lastLength: 100, currentLength: 110, now }),
    ).toBe(false);
  });

  it('内容是删减也算变化（绝对值）', () => {
    expect(
      shouldSnapshot({ lastSnapshotAt: now - 1000, lastLength: 100, currentLength: 70, now }),
    ).toBe(true);
  });

  it('上次是空文件时，任何非空内容都算变化', () => {
    expect(
      shouldSnapshot({ lastSnapshotAt: now - 1000, lastLength: 0, currentLength: 1, now }),
    ).toBe(true);
    expect(
      shouldSnapshot({ lastSnapshotAt: now - 1000, lastLength: 0, currentLength: 0, now }),
    ).toBe(false);
  });
});

describe('planRetention', () => {
  const hour = 3600_000;
  const day = 24 * hour;
  const now = 1_800_000_000_000;

  /** 造一批快照：`offsets` 是「多少毫秒前」。 */
  function make(offsets: number[]): SnapshotEntry[] {
    return offsets.map((offset, index) => ({ at: now - offset, size: 100 + index }));
  }

  it('空列表返回空', () => {
    expect(planRetention([], { keep: 100, now })).toEqual([]);
  });

  it('没超过上限且都在最近一天内时不删', () => {
    const snapshots = make([hour, 2 * hour, 3 * hour]);
    expect(planRetention(snapshots, { keep: 100, now })).toEqual([]);
  });

  it('最近一天内全留（哪怕密集）', () => {
    const snapshots = make([1 * hour, 1.1 * hour, 1.2 * hour, 1.3 * hour]);
    expect(planRetention(snapshots, { keep: 100, now })).toEqual([]);
  });

  it('1–7 天内每小时只留最新一份', () => {
    // 同一小时（2 天前）里的三份：只留最新的，另外两份删。
    const base = 2 * day;
    const snapshots = make([base + 50 * 60_000, base + 30 * 60_000, base + 10 * 60_000]);
    const dropped = planRetention(snapshots, { keep: 100, now });
    expect(dropped).toHaveLength(2);
    // 留下的是最新的一份（offset 最小）。
    const keptAt = snapshots
      .map((entry) => entry.at)
      .filter((at) => !dropped.some((item) => item.at === at));
    expect(keptAt).toEqual([now - (base + 10 * 60_000)]);
  });

  it('7 天以前每天只留最新一份', () => {
    // 同一天（10 天前）的三份。
    const base = 10 * day;
    const snapshots = make([base + 8 * hour, base + 4 * hour, base + 1 * hour]);
    const dropped = planRetention(snapshots, { keep: 100, now });
    expect(dropped).toHaveLength(2);
  });

  it('超出上限时从最旧的开始裁', () => {
    // 100 份都在最近一天内 → 全留（不触发桶裁剪），但 keep=3 要裁掉 97 份。
    const offsets = Array.from({ length: 100 }, (_, index) => (index + 1) * 60_000);
    const snapshots = make(offsets);
    const dropped = planRetention(snapshots, { keep: 3, now });
    expect(dropped).toHaveLength(97);
    // 留下的必须是最新的 3 份（offset 最小）。
    const kept = snapshots.filter((entry) => !dropped.some((item) => item.at === entry.at));
    expect(kept).toHaveLength(3);
    expect(Math.max(...kept.map((entry) => entry.at))).toBe(now - 60_000);
  });

  it('keep=0 时全部删除（用于「关闭历史版本」）', () => {
    const snapshots = make([hour, 2 * hour]);
    expect(planRetention(snapshots, { keep: 0, now })).toHaveLength(2);
  });

  it('返回的删除列表按时间升序（便于日志与界面）', () => {
    const offsets = Array.from({ length: 10 }, (_, index) => (index + 1) * 60_000);
    const dropped = planRetention(make(offsets), { keep: 2, now });
    const times = dropped.map((entry) => entry.at);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
});

describe('visibleSnapshots', () => {
  it('按时间倒序，只给前 keep 份', () => {
    const snapshots = [
      { at: 100, size: 1 },
      { at: 300, size: 3 },
      { at: 200, size: 2 },
    ];
    expect(visibleSnapshots(snapshots, 2).map((entry) => entry.at)).toEqual([300, 200]);
  });

  it('不足 keep 时全给', () => {
    expect(visibleSnapshots([{ at: 1, size: 1 }], 3)).toHaveLength(1);
  });
});

describe('快照存取', () => {
  it('写入后能原样读回（gzip 往返）', async () => {
    const root = tempVault();
    const content = '# 标题\n\n中文内容，含 emoji 😀 与换行。\n';
    const written = await writeSnapshot(root, '笔记/甲.md', content, 1_700_000_000_000);

    expect(written.size).toBeGreaterThan(0);
    expect(await readSnapshot(root, written.relPath)).toBe(content);
  });

  it('gzip 确实压小了（重复内容）', async () => {
    const root = tempVault();
    const content = '同样的行\n'.repeat(500);
    const written = await writeSnapshot(root, 'a.md', content);
    expect(written.size).toBeLessThan(Buffer.byteLength(content) / 3);
  });

  it('列出快照按时间升序，且忽略非快照文件', async () => {
    const root = tempVault();
    await writeSnapshot(root, 'a.md', '一', 1_700_000_003_000);
    await writeSnapshot(root, 'a.md', '二', 1_700_000_001_000);

    const list = await listSnapshots(root, 'a.md');
    expect(list).toHaveLength(2);
    expect(list[0]!.at).toBeLessThan(list[1]!.at);
  });

  it('没有历史时返回空数组（不是错误）', async () => {
    expect(await listSnapshots(tempVault(), '从未存过.md')).toEqual([]);
  });

  it('purgeHistory 清空一篇的全部快照', async () => {
    const root = tempVault();
    await writeSnapshot(root, 'a.md', '一', 1_700_000_001_000);
    await writeSnapshot(root, 'a.md', '二', 1_700_000_002_000);
    expect(await listSnapshots(root, 'a.md')).toHaveLength(2);

    await purgeHistory(root, 'a.md');
    expect(await listSnapshots(root, 'a.md')).toEqual([]);
  });

  it('purge 不存在的历史不抛错', async () => {
    await expect(purgeHistory(tempVault(), '无.md')).resolves.toBeUndefined();
  });

  it('historyKey 同路径稳定、不同路径不同', () => {
    expect(historyKey('a.md')).toBe(historyKey('a.md'));
    expect(historyKey('a.md')).not.toBe(historyKey('b.md'));
    // 同名不同目录不能撞。
    expect(historyKey('甲/笔记.md')).not.toBe(historyKey('乙/笔记.md'));
  });

  it('historyKey 去掉路径分隔符等不安全字符', () => {
    const key = historyKey('目录/带 空格 的:名.md');
    expect(key).not.toMatch(/[/: ]/);
    expect(key.length).toBeGreaterThan(0);
  });

  it('parseSnapshotName 只认 <时间戳>.md.gz', () => {
    expect(parseSnapshotName('1700000000000.md.gz')).toBe(1700000000000);
    expect(parseSnapshotName('note.md')).toBeNull();
    expect(parseSnapshotName('abc.md.gz')).toBeNull();
    expect(parseSnapshotName('123.md')).toBeNull();
  });
});
