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
   * 快速记录：追加到收集箱并打开它。
   *
   * 用 `window.prompt` 而不是自绘弹层：这是「随手记一句」的场景，
   * 原生输入框是零延迟的；做成弹层反而多一次动画。
   */
  async function capture(): Promise<void> {
    const text = window.prompt('记录一条想法（会追加到收集箱）：');
    if (!text || text.trim() === '') return;
    const result = await window.zz.capture.append({ text }).catch(() => null);
    if (!result || !result.ok) return;
    await deps.refresh();
    deps.open(result.data.relPath);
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
