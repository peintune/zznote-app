import { ASSISTANT_ACCELERATOR, ZZ_ERROR_CODES, ZzError, type IpcInput } from '@zznote/shared';

import { zhCN } from '../renderer/i18n/zh-CN';
import { readCapturePrefs, writeCapturePrefs } from './capture-prefs';
import { createCaptureShortcut, type ShortcutApi } from './capture-shortcut';

export function createAssistantShortcut(
  file: string,
  api: ShortcutApi,
  show: () => void,
  register: boolean,
) {
  let prefs = readCapturePrefs(file, { globalShortcut: true, accelerator: ASSISTANT_ACCELERATOR });
  const shortcut = createCaptureShortcut(api, show, prefs.accelerator);
  if (prefs.globalShortcut && register) shortcut.enable();

  function get() {
    return { ...prefs, registered: shortcut.registered() };
  }

  function update(input: IpcInput<'assistant.setShortcut'>) {
    const previous = get();
    const next = {
      globalShortcut: input.globalShortcut ?? previous.globalShortcut,
      accelerator:
        input.accelerator
          ?.split('+')
          .map((part) => part.trim())
          .join('+') ?? previous.accelerator,
    };
    if (
      /^(CommandOrControl|CmdOrCtrl|Command|Cmd|Control|Ctrl|Super|Meta)\+J$/i.test(
        next.accelerator,
      )
    ) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, zhCN.assistantShortcutReserved);
    }
    if (register && next.globalShortcut && !shortcut.change(next.accelerator)) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, zhCN.assistantShortcutTaken);
    }
    if (!writeCapturePrefs(file, next)) {
      if (!previous.registered || !shortcut.change(previous.accelerator)) {
        shortcut.recordOnly(previous.accelerator);
      }
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, zhCN.captureSettingSaveFailed);
    }
    if (!register || !next.globalShortcut) shortcut.recordOnly(next.accelerator);
    prefs = next;
    return get();
  }

  return { get, update, stop: shortcut.disable };
}
