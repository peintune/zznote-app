/**
 * 双链联想的候选来源（ED-05）。
 *
 * 候选是**全库笔记名**，从索引的 `listPaths` 一次取回。为什么不用
 * `searchNames` 每次输入都查一次：
 * - 手册 04 要求联想 < 100ms，而 IPC 一次往返在主进程忙时会超过这个数；
 * - 文件名搜索的排序（trigram/rank）对「边打字边过滤」这种高频小查询并不划算，
 *     本地对 2000 条字符串做包含判断是微秒级。
 *
 * 上限 2000 条：一次会话打开上百个笔记库也不会占多少内存，而单库超过 2000 篇
 * 时用户更可能用 Cmd+P（那里有完整检索），所以这里不做分页。
 */

export interface SuggestCandidate {
  /** 写进 `[[...]]` 的值：笔记主名。 */
  value: string;
  /** 展示文本：frontmatter 的 title 优先，否则文件名。 */
  label: string;
  /** 目录路径，用于同名笔记的辨识。 */
  detail?: string;
}

/** 从路径推主名与目录。 */
export function splitNotePath(relPath: string): { name: string; dir: string } {
  const normalized = relPath.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  const file = slash < 0 ? normalized : normalized.slice(slash + 1);
  const dir = slash < 0 ? '' : normalized.slice(0, slash);
  return { name: file.replace(/\.(md|markdown)$/i, ''), dir };
}

/** 把 `index.listPaths` 的结果转成候选。 */
export function toCandidates(
  files: readonly { path: string; title: string }[],
): SuggestCandidate[] {
  return files.map((file) => {
    const { name, dir } = splitNotePath(file.path);
    const label = file.title.trim() === '' ? name : file.title;
    return dir === '' ? { value: name, label } : { value: name, label, detail: dir };
  });
}

/** 通过 IPC 拉候选。失败时返回空数组（联想不可用不该阻断编辑）。 */
export async function loadCandidates(limit = 2000): Promise<SuggestCandidate[]> {
  const result = await window.zz.index.listPaths({ limit }).catch(() => null);
  if (!result || !result.ok) return [];
  return toCandidates(result.data.files);
}
