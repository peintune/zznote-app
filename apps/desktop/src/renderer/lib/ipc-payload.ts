/**
 * 主进程 → renderer 的 IPC 传参清洗（UI-04）。
 *
 * 起因是一个真实故障：保存笔记时报 `An object could not be cloned.`
 *
 * 根因不在 IPC 契约，而在 Vue：`ref<{hash,mtimeMs,size}>(...)` 里放对象时，
 * 读出来的 `version.value` 是 **Proxy**。Electron 的 IPC 走结构化克隆，
 * 而结构化克隆遇到 Proxy 直接抛 `DataCloneError`——**即使 Proxy 包的是普通对象**。
 *
 * 所以「把对象交给 IPC」之前必须转成普通对象。这里不用 `JSON.parse(JSON.stringify())`
 * （会丢 `undefined`、把 `Date` 变字符串、遇到循环引用抛错），只用浅解构：
 * 版本、目录项、设置项都是一层结构，浅解构足够且没有副作用。
 */

/**
 * 把 Vue 的 Proxy（或任何对象）转成可结构化克隆的普通对象。
 *
 * 传 `null`/`undefined` 原样返回——`expected: version.value` 在新建文件时就是 null，
 * 调用方不必自己判空（判空反而是重复逻辑，容易漏）。
 */
export function cloneable<T extends object>(value: T | null | undefined): T | null {
  if (value === null || value === undefined) return null;
  // 展开运算符读的是 Proxy 的 get trap，产出一个真正的普通对象。
  return { ...value };
}

/**
 * 专门给文件版本用。
 *
 * 单独一个函数是为了让「这里必须解包」在调用处自解释：`cloneable` 太泛，
 * 在读代码时看不出「为什么非加不可」。
 */
export function plainVersion<T extends { hash: string; mtimeMs: number; size: number }>(
  version: T | null | undefined,
): { hash: string; mtimeMs: number; size: number } | null {
  if (!version) return null;
  return { hash: version.hash, mtimeMs: version.mtimeMs, size: version.size };
}
