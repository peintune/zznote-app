# 0097 全局快速记录：常驻隐藏小窗、`Alt+Space`，并修复侧栏按钮

- 状态：已接受
- 日期：2026-11-22
- 关联：ED-08；补充 0030（ED-06）；手册 04「快速记录」

## 背景

手册 04 要求快速记录有全局快捷键（默认 `Alt+Space`），ED-06 把它记为遗留：需要主进程 `globalShortcut`、独立小窗和单实例协调。

排查时发现一个更严重的问题：**侧栏「快速记录」按钮在 Electron 里根本不能用。** `useNotes.capture()` 调的是 `window.prompt()`，Electron 不支持，点击会抛 `prompt() is not supported`（在真实应用里点按钮复现）。ED-06 的 E2E 只直接调 `capture.append` 这个 IPC，从没点过按钮，所以一直没被发现。

## 决定

**1. 一个常驻隐藏的小窗，快捷键和侧栏按钮共用。**
`apps/desktop/src/main/capture-window.ts`。启动时预创建并加载（保持隐藏），按键时只做 `show()`。页面是同一个 renderer 包，用 `index.html?view=capture` 选根组件；主窗口的根组件改为动态 `import`，小窗因此不加载文件树、编辑器和各 store。CSP、沙箱、preload 与主窗口一致，没有新增放宽路径。

**2. 保存即收起，失败才留下。** 回车保存并立刻收起，不弹「已保存」。失败时留在窗口里显示原因，文字不丢。`Shift+回车` 换行（保存时压成一行，沿用 `appendCapture`），`Esc` 放弃。

**3. 输入法组词期间的回车不保存。** 同时看 `isComposing`、`compositionstart` 状态和 `keyCode === 229`。macOS 上 `compositionend` 先于最后一次 `keydown`，那时 `isComposing` 已是 false，只有 `keyCode` 还能识别。判断抽成纯函数 `captureKeyAction` 单测。

**4. 快捷键状态机单独成层**（`capture-shortcut.ts`，通过 `ShortcutApi` 注入，可在 Node 单测）。`register` 失败不抛异常、只返回 `false`；状态机只在**自己注册成功**时才认为持有，重复启用幂等，没持有时不去注销（那个键可能属于别的软件）。

**5. 偏好**（`capture-prefs.ts`）：一个布尔值，默认开启，关闭时写 `false` 落盘。设置页（外观页里的「快速记录」）有开关。

**6. 侧栏按钮改为唤出同一个小窗**，不再自动打开收集箱笔记（小窗保存即收起，跳转会打断用户）。主窗口重新获得焦点时重载文件树根目录，否则用户记完回来看不到刚建的「收集箱」。

**7. E2E 里不注册真实快捷键**，避免占用开发者机器上自己的 `Alt+Space`。

### 靠实验定下来的几个细节

| 问题 | 实验 | 结论 |
|---|---|---|
| 小窗用什么窗口类型 | 前台应用设为访达，分别 `show()` 一个 `type:'panel'` 和一个普通窗口 | panel：前台仍是访达，且拿到键盘焦点。普通窗口：前台被抢成本应用。macOS 上用 panel |
| Dock 图标 | `setVisibleOnAllWorkspaces(true, …)` 前后看 `app.dock.isVisible()` | 不带 `skipTransformProcessType` 时 Dock 图标消失；带上则保留 |
| 隐藏小窗是否计入 `getAllWindows()` | 销毁主窗口后数窗口 | 计入。所以 `activate` 不能再数全部窗口，改为只看主窗口；非 macOS 上主窗口关闭时主动退出（隐藏小窗不会触发 `window-all-closed`） |
| 懒创建的首次延迟 | 不预创建时，从 `capture.open` 到输入框聚焦 | 156、238、740 ms；预创建后多数在 40 到 75 ms |

## 备选方案

- **继续用 `prompt`。** 不可用。
- **每次按键新建窗口。** 要重新加载页面，首次可达数百毫秒。
- **失焦不收起。** 小窗会留在屏幕上挡东西。当前失焦即收起（E2E 里关闭，那里没有真实系统焦点）。
- **默认关闭快捷键。** 见下面「需要决定」。

## 验证

- `pnpm check` 六步通过；`pnpm test` 163 个文件 2130 条通过（新增 `capture-shortcut.test.ts`、`capture-submit.test.ts` 共 29 条）。
- Electron E2E `ed08.mjs`：点真实的侧栏按钮唤出真实小窗；输入框聚焦；空内容不能保存；回车保存到当天收集箱并收起；再次唤出输入框为空；追加不覆盖；Shift+回车换行并压成一行；Esc 不写入；主窗口聚焦后树里出现「收集箱」；设置开关落盘；非法入参被拒绝。**连续 6 次通过。**
- 变异：把按钮改回 `window.prompt`，E2E 失败；删掉输入法保护，4 条单测失败。
- 第一版 E2E 偶发失败：等「收集箱目录存在」就去读文件，而目录先于文件出现。改为等接下来要断言的那个事实本身（文件里出现该文字），其余固定睡眠也都换成了状态等待。

## 未验证与限制

- **没有验证按下真实的 `Alt+Space` 会触发小窗。** 我想用 `osascript` 向桌面注入一次按键来验证，被自动模式的分类器拦下（会向正在使用的系统注入键盘事件），我没有绕过。触发后的行为（显示、聚焦、记录、收起）靠 `capture.open` 覆盖，它与快捷键回调调用同一个 `window.show()`，但「系统把按键送到回调」这一步没测。
- **「已被占用」提示在 macOS 上可能不会出现，原因没查清。** 我起了两个独立的 Electron 进程，第一个已持有 `Alt+Space`，第二个的 `register()` 仍返回 `true`（macOS 26.6.2、Electron 44.11.3）。我没能确认这时按键会送到哪个进程，或者两个都收到：注入按键的那次尝试被拦了。所以只能确定「`register` 返回 `true` 不等于独占」，设置页那条警告只在 `register` 返回 `false` 时出现，不能依赖它发现冲突。
- **Windows 与 Linux 完全没测。** 尤其 Windows 上 `Alt+Space` 默认是窗口系统菜单的快捷键，能否注册、是否与系统行为冲突，未知。
- **延迟抖动的原因没查清。** 预创建后多数在 40 到 75 ms，但有些次数在 500 到 1000 ms。panel 与普通窗口的分布一样，所以不是窗口类型的问题；测试时机器负载平均值约 18，原因更可能是系统负载，但我没有在空闲机器上验证。
- 没有跑完整的 `pnpm test:e2e`，只跑了 `ed08`、`notes`、`security`、`vault`、`ui-shell`、`ui07`，均通过。
- 失焦即收起的行为只在代码里实现，E2E 没覆盖（E2E 里关闭）。

## 已决定

**默认开启全局快捷键。** 2026-11-22 负责人确认：保持手册 04 的默认（开启）。已知代价照旧：它占用整台电脑的 `Alt+Space`，macOS 上 `Option+Space` 输入不换行空格的方式会在所有应用里失效；目前没有首次启动的提示，用户只能在设置里发现并关闭。如果以后收到相关反馈，再考虑首次启动时说明一次。

## 影响

- 手册 04「快速记录」：标记全局快捷键已实现，并注明上面的限制。
- 登记：新增 IPC 通道 `capture.state`、`capture.open`、`capture.hide`、`capture.getPrefs`、`capture.setPrefs`，事件 `capture.shown`；新增本地偏好文件 `userData/capture-prefs.json`；不新增依赖、错误码或遥测事件（沿用 `note_created` 的 `source: 'capture'`）。
- `capture.append` 的处理器从 `notes-ipc.ts` 移到 `capture-ipc.ts`，契约不变。
- 删除未使用的文案 `capturePrompt`。
