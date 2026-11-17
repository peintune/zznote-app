/**
 * 点击脚注引用 / 脚注标签时的跳转（ED-07）。
 *
 * 引用（上标）是原子节点，定义左边的 `[1]` 标签是 `contenteditable=false`，
 * 两者自己都没有可编辑的内容；不处理的话，点上去光标不动，用户会以为脚注改不了。
 * 这里把点击转成 `goToFootnoteDef` 命令：两处都进入该脚注的正文。
 *
 * 返回 `true` 表示这次点击已处理（交给 ProseMirror 的 `handleClick` 链短路）。
 */

interface FootnoteEditorLike {
  isEditable: boolean;
  commands: { goToFootnoteDef: (label: string) => boolean };
}

export function handleFootnoteClick(
  editor: FootnoteEditorLike | null | undefined,
  target: EventTarget | null,
): boolean {
  if (!editor?.isEditable || !(target instanceof HTMLElement)) return false;

  const ref = target.closest<HTMLElement>('sup[data-type="footnote-ref"]');
  if (ref) return editor.commands.goToFootnoteDef(ref.dataset.label ?? '');

  const label = target.closest<HTMLElement>('.zz-footnote-label');
  const def = label?.closest<HTMLElement>('[data-type="footnote-def"]');
  if (def) return editor.commands.goToFootnoteDef(def.dataset.label ?? '');

  return false;
}
