/**
 * 「这次 dirty 变化该记到哪篇笔记头上」（UI-07）。
 *
 * 从 `NoteEditor` 抽出来的纯函数。原来的判断散在组件里，而这个逻辑
 * 有一个真实的竞态（见下），抽出来才能用测试守住。
 *
 * ## 竞态是什么
 *
 * `vault.activePath` 是**同步**变的（点标签立刻生效），而 `load()` 是**异步**的
 * （要读磁盘）。在「已切到新笔记、但新内容还没加载完」这个窗口里：
 *
 * - `dirty` 读到的还是**上一篇**的值；
 * - 若此时直接 `setDirty(activePath, dirty)`，就把旧笔记的脏标记
 *   记到了新笔记头上。
 *
 * 用户看到的现象：切到一篇从没改过的笔记，标签上却出现了未保存圆点；
 * 接着点别的笔记就莫名弹出「有未保存改动」。
 *
 * ## 判断规则
 *
 * 三个条件全部满足才写：
 * 1. 有激活路径；
 * 2. 激活路径 == 内容所属路径（切换瞬间不相等）；
 * 3. 不在加载中（加载中 dirty 是上一篇的残留值）。
 *
 * 加载完成时由 `load()` 的 finally 补写一次最终状态，所以不会漏。
 */

export interface DirtyWriteInput {
  /** 标签上这次要写的路径（`vault.activePath`）。 */
  activePath: string | null;
  /** 当前编辑器内容属于哪个路径。 */
  owner: string | null;
  /** 是否正在加载新文档。 */
  loading: boolean;
}

/**
 * 本次 dirty 变化是否应该写入标签。
 *
 * 返回 `false` 表示「这次变化不属于激活路径，跳过」。
 */
export function shouldWriteDirty(input: DirtyWriteInput): boolean {
  const { activePath, owner, loading } = input;
  if (!activePath) return false;
  if (loading) return false;
  return activePath === owner;
}

/**
 * 加载结束时该写什么值。
 *
 * 加载完成代表「新文档已就位、内容与原文一致」，因此一定是不脏的——
 * 除非用户在加载期间就开始输入（几乎不可能，但保留参数便于推理）。
 *
 * 这个函数存在的意义是让「finally 里必须补写一次」这件事有据可依：
 * 上面的 `shouldWriteDirty` 在 loading 期间会跳过所有变化，
 * 不补这一次，上一篇残留的脏标记会永久留在新标签上。
 */
export function dirtyAfterLoad(contentEqualsOriginal: boolean): boolean {
  return !contentEqualsOriginal;
}
