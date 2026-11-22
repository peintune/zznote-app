/**
 * 窗口重新获得焦点时重载文件树根目录（ED-08）。
 *
 * 快速记录小窗是另一个窗口，它写入的收集箱文件，主窗口的树不会感知
 * （树是懒加载的，不订阅磁盘变化）。不刷新的话，用户记完一条回来，
 * 侧栏里没有「收集箱」，会以为没记上。
 *
 * 只重载根目录一层：不收拢用户展开的目录，也不动当前打开的笔记。
 * 依赖通过参数注入，composable 本身不认识 store。
 */

import { onBeforeUnmount, onMounted } from 'vue';

export function useRefreshOnFocus(deps: {
  hasVault: () => boolean;
  reloadRoot: () => Promise<void>;
}): void {
  const onFocus = (): void => {
    if (deps.hasVault()) void deps.reloadRoot();
  };
  onMounted(() => window.addEventListener('focus', onFocus));
  onBeforeUnmount(() => window.removeEventListener('focus', onFocus));
}
