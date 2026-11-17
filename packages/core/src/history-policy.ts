/**
 * 历史版本的保留策略（ED-06）。
 *
 * 手册 03：
 * - 距上次快照超过 10 分钟，或内容变化超过 20%，就存一份 gzip 快照；
 * - 每篇最多 100 份，超出后按时间衰减删除（最近一天全留、一周内每小时留一份、
 *   再往前每天留一份）；
 * - **免费版只保留最近 3 份**（Pro 才 100 份）。
 *
 * 全是纯函数：`shouldSnapshot` 决定「这次保存要不要存」，`planRetention` 决定
 * 「存完之后删哪些」。把它们从文件 IO 里抽出来，是因为这两条规则最容易写错
 * （尤其是「按时间衰减」的边界），而写错的后果是**悄悄删掉用户的历史版本**。
 */

/** 一份已有快照。 */
export interface SnapshotEntry {
  /** 快照时间（毫秒时间戳）。 */
  at: number;
  /** 字节数（仅用于界面展示）。 */
  size: number;
}

/** 快照判定输入。 */
export interface SnapshotInput {
  /** 上次快照时间；从未存过为 `null`。 */
  lastSnapshotAt: number | null;
  /** 上次快照时的内容字数。 */
  lastLength: number;
  /** 当前内容字数。 */
  currentLength: number;
  /** 当前时间。 */
  now: number;
}

/** 判定阈值（手册 03 的硬编码数）。 */
export const SNAPSHOT_RULES = {
  /** 距上次快照超过 10 分钟。 */
  minIntervalMs: 10 * 60 * 1000,
  /** 内容长度变化超过 20%。 */
  changeRatio: 0.2,
} as const;

/**
 * 这次保存要不要存快照。
 *
 * 两条规则是**或**的关系：时间够久 或 变化够大。都是「或」而不是「且」——
 * 「且」会让「改了 30% 但只过了 2 分钟」不存快照，而那种情况恰恰最需要能回退。
 *
 * 首次保存（`lastSnapshotAt === null`）不存：那等于把「刚创建的空笔记」存成历史，
 * 而用户此刻并没有可回退的内容。
 */
export function shouldSnapshot(input: SnapshotInput): boolean {
  if (input.lastSnapshotAt === null) return false;

  const elapsed = input.now - input.lastSnapshotAt;
  if (elapsed >= SNAPSHOT_RULES.minIntervalMs) return true;

  // 上次是空文件时，任何非空内容都算「变化无穷大」。
  if (input.lastLength === 0) return input.currentLength > 0;

  const ratio = Math.abs(input.currentLength - input.lastLength) / input.lastLength;
  return ratio >= SNAPSHOT_RULES.changeRatio;
}

/** 保留策略参数。 */
export interface RetentionOptions {
  /** 最多保留多少份（免费 3 / Pro 100）。 */
  keep: number;
  /** 当前时间，用于算「最近一天 / 一周内 / 更早」。 */
  now: number;
}

/**
 * 决定删哪些快照。
 *
 * 分三档（手册 03）：
 * - **最近 24 小时**：全留；
 * - **1 天内到 7 天**：每小时最多留 1 份（取该小时里最新的一份）；
 * - **7 天以前**：每天最多留 1 份（取该天里最新的一份）。
 *
 * 然后如果还剩超过 `keep` 份，从**最旧**的开始裁掉——
 * 因为「最近的变化」对用户价值更高。
 *
 * 返回要删除的条目（不是保留的），这样调用方直接照单删。
 */
export function planRetention(
  snapshots: readonly SnapshotEntry[],
  options: RetentionOptions,
): SnapshotEntry[] {
  if (snapshots.length === 0) return [];

  // 按时间升序处理；界面展示也用这个顺序。
  const sorted = [...snapshots].sort((a, b) => a.at - b.at);
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;

  const kept: SnapshotEntry[] = [];
  const byBucket = new Map<string, SnapshotEntry>();

  for (const entry of sorted) {
    const age = options.now - entry.at;

    if (age <= day) {
      // 最近一天全留。
      kept.push(entry);
      continue;
    }

    const bucket =
      age <= 7 * day ? `h:${Math.floor(entry.at / hour)}` : `d:${Math.floor(entry.at / day)}`;

    const existing = byBucket.get(bucket);
    if (!existing || entry.at > existing.at) {
      // 同一桶里只留最新的一份；被顶掉的那份要进删除列表。
      if (existing) kept.splice(kept.indexOf(existing), 1);
      byBucket.set(bucket, entry);
      kept.push(entry);
    }
  }

  // 超出上限时从最旧的开始裁。
  kept.sort((a, b) => a.at - b.at);
  const overflow = kept.length - options.keep;
  const dropped = overflow > 0 ? kept.slice(0, overflow) : [];

  // 删除列表 = 被桶顶掉的 + 超出上限的。
  const keptSet = new Set(kept.map((entry) => entry.at));
  const byBucketDropped = sorted.filter((entry) => {
    if (keptSet.has(entry.at)) return false;
    // 只算那些「曾经进过桶又被顶掉」的：最近一天的不可能被顶掉。
    return options.now - entry.at > day;
  });

  return [
    ...byBucketDropped,
    ...dropped.filter((entry) => !byBucketDropped.some((item) => item.at === entry.at)),
  ].sort((a, b) => a.at - b.at);
}

/**
 * 把快照列表压成界面用的行。
 *
 * 免费版只显示最近 `keep` 份；这一点在**取列表时**就要过滤，
 * 而不是只在删除时——否则免费用户能看到 100 份、点「恢复」却被拒，体验更差。
 */
export function visibleSnapshots(
  snapshots: readonly SnapshotEntry[],
  keep: number,
): SnapshotEntry[] {
  return [...snapshots].sort((a, b) => b.at - a.at).slice(0, keep);
}
