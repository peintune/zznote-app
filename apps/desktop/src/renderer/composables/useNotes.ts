/**
 * 模板、每日笔记、快速记录、历史版本（ED-06）。
 *
 * 从 `AppShell.vue` 抽出来：外壳只该管「布局与路由」，而这几件事都要
 * 「调 IPC + 刷文件树 + 开标签」，是完整的一小段业务。放进外壳会让它
 * 超过 Vue 组件 300 行上限，逻辑也会散在打开笔记的函数之间。
 *
 * 依赖通过参数注入（open / refresh），composable 本身不认识 store。
 */

import { ref } from 'vue';

/** 依赖：打开一篇笔记、刷新文件树。 */
export interface NotesDeps {
  open: (relPath: string) => void;
  refresh: () => Promise<void>;
  /** 光标定位（模板 `{{cursor}}`）。 */
  gotoOffset: (offset: number) => void;
}

export function useNotes(deps: NotesDeps) {
  /** 历史版本对话框是否打开。 */
  const historyOpen = ref(false);

  /**
   * 打开今日日记。
   *
   * 不存在时由主进程按 `templates/每日笔记.md` 创建；创建后必须刷文件树，
   * 否则新文件在侧栏里看不见（树是懒加载的，不感知磁盘变化）。
   */
  async function openDaily(): Promise<void> {
    const result = await window.zz.daily.open({}).catch(() => null);
    if (!result || !result.ok) return;
    if (result.data.created) await deps.refresh();
    deps.open(result.data.relPath);
  }

  /**
   * 快速记录：唤出快速记录小窗。
   *
   * 不能用 `window.prompt`：Electron 不支持（调用会抛 `prompt() is not supported`，
   * 侧栏这个按钮因此一直是坏的，直到 ED-08 才发现——E2E 当时直接调 IPC，没点过按钮）。
   * 改成与全局快捷键同一个小窗，两个入口行为一致。
   *
   * 记完之后**不再自动打开收集箱笔记**：小窗保存后立刻收起，用户要看就去文件树。
   * 之前的「记完跳过去」在 prompt 方案里是顺手，在小窗里会打断正在做的事。
   */
  async function capture(): Promise<void> {
    await window.zz.capture.open({}).catch(() => null);
  }

  /**
   * 从模板新建笔记。
   *
   * 命名 `<模板名>-<时间戳后缀>`：用户不会先想好名字再选模板，
   * 给一个能立刻动手的名字比弹「请输入文件名」更顺。
   */
  async function newFromTemplate(relPath: string): Promise<void> {
    const listed = await window.zz.template.list({}).catch(() => null);
    if (!listed || !listed.ok) return;
    const picked = listed.data.templates.find((item) => item.relPath === relPath);
    if (!picked) return;

    const title = `${picked.name}-${String(Date.now()).slice(-6)}`;
    const rendered = await window.zz.template.render({ relPath, title }).catch(() => null);
    if (!rendered || !rendered.ok) return;

    const target = `模板新建/${title}.md`;
    const written = await window.zz.vault.writeFile({
      relPath: target,
      content: rendered.data.content,
      expected: null,
    });
    if (!written.ok) return;

    await deps.refresh();
    deps.open(target);
    if (rendered.data.cursor !== null) deps.gotoOffset(rendered.data.cursor);
  }

  /** 列模板（界面的「从模板新建」菜单用）。 */
  async function templates(): Promise<{ name: string; relPath: string }[]> {
    const result = await window.zz.template.list({}).catch(() => null);
    return result && result.ok ? result.data.templates : [];
  }

  return { historyOpen, openDaily, capture, newFromTemplate, templates };
}
