/**
 * 侧栏拖拽调宽（UI-03）。
 *
 * 用 pointer 事件而不是 mouse：pointer 天然带 setPointerCapture，
 * 鼠标拖到编辑器上方甚至窗口边缘时事件也不会丢——这是自绘分隔条最容易踩的坑。
 *
 * 宽度写进 `ui.sidebarWidth`（180–400，localStorage 持久化），
 * 组件只负责在右侧边缘渲染一个 5px 的手柄。
 */

import { onBeforeUnmount, ref, type Ref } from 'vue';

import { useUiStore } from '../stores/ui';

/** 双击手柄复位到这个宽度（与 DESIGN.md 的默认侧栏宽度一致）。 */
export const DEFAULT_SIDEBAR_WIDTH = 260;

export interface SidebarResizeApi {
  /** 正在拖拽（用于给手柄加高亮态）。 */
  dragging: Ref<boolean>;
  /** 手柄 pointerdown 处理器。 */
  start: (event: PointerEvent) => void;
  /** 双击复位。 */
  reset: () => void;
}

export function useSidebarResize(): SidebarResizeApi {
  const ui = useUiStore();
  const dragging = ref(false);

  let startX = 0;
  let startWidth = 0;
  let pointerId = -1;
  let target: HTMLElement | null = null;

  function onMove(event: PointerEvent): void {
    if (!dragging.value) return;
    // 用位移增量而不是「鼠标 x」：手柄不一定贴在最左边，且要支持窗口缩放。
    ui.setSidebarWidth(startWidth + (event.clientX - startX));
  }

  function onUp(): void {
    if (!dragging.value) return;
    dragging.value = false;
    target?.releasePointerCapture?.(pointerId);
    target = null;
    pointerId = -1;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    // 拖拽结束时去掉全局光标覆盖。
    document.body.classList.remove('zz-resizing');
  }

  function start(event: PointerEvent): void {
    // 只响应左键/触控笔；右键拖拽不调宽。
    if (event.button !== 0) return;
    event.preventDefault();
    dragging.value = true;
    startX = event.clientX;
    startWidth = ui.sidebarWidth;
    pointerId = event.pointerId;
    target = event.currentTarget as HTMLElement;
    target.setPointerCapture?.(pointerId);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    // 拖拽期间整个 body 上锁成 col-resize，避免在编辑器上出现文字光标。
    document.body.classList.add('zz-resizing');
  }

  function reset(): void {
    ui.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
  }

  onBeforeUnmount(() => {
    if (dragging.value) onUp();
  });

  return { dragging, start, reset };
}
