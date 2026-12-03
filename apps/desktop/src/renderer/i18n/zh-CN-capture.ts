/** 快速记录小窗与设置（ED-08）。 */
export const captureMessages = {
  captureTitle: '快速记录',
  captureWhere: '记到「{name}」的收集箱',
  capturePlaceholder: '记一句，回车保存',
  captureKeys: '回车保存 · Shift+回车换行 · Esc 放弃',
  captureGlobalHint: '在任意应用按 {key} 打开收集箱',
  captureGlobalDisabled: '全局快捷键已关闭（{key}）',
  captureGlobalUnavailable: '全局快捷键未注册（{key}），可在设置中更换',
  captureSave: '保存',
  captureNoVault: '还没有打开笔记库。请先在主窗口打开或创建一个，再来记录。',
  captureTooLong: '内容太长，请分成几条记录。',
  captureFailed: '没有保存成功，请再试一次。',
  captureSettingTitle: '快速记录',
  captureSettingShortcut: '在任何应用里用快捷键快速记一句',
  captureSettingKeyLabel: '快捷键',
  captureSettingRecording: '请按下新的组合键…',
  captureSettingChange: '修改',
  captureSettingCancel: '取消',
  captureSettingSaveFailed: '快捷键没有保存，请换一个组合再试。',
  captureSettingHint: '记录会追加到当天的收集箱。关闭后仍可从侧栏的「快速记录」打开。',
  captureSettingTaken:
    '这个快捷键已被其它软件占用，没有注册成功。可以点「修改」换一个组合，或先关闭占用它的软件。',
} as const;
