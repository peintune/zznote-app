# 0100 快速记录的全局快捷键：默认改为 `CommandOrControl+Shift+Space`，并允许用户修改

- 状态：已接受
- 日期：2026-11-23
- 关联：UI-11；修订 0097（ED-08）的默认键；手册 04「快速记录」

## 背景

ADR 0097 把全局快捷键默认设为 `Alt+Space`。用户报告它在自己的电脑上被其它软件占用，按下没有反应。

`globalShortcut.register` 注册失败时只返回 `false`，不抛异常，所以应用里看不到任何错误，只有设置页的「已被占用」提示。这个提示在 0097 里已经记为限制（macOS 上另一个进程已持有同一键时，`register` 仍可能返回成功）。也就是说，提示可能不出现，用户只会觉得按键没用。

另外，0097 的快捷键写死在主进程常量里，用户无法改。

## 决定

**1. 默认键改为 `CommandOrControl+Shift+Space`。**

`CommandOrControl` 在 macOS 上是 Cmd，在其它平台是 Ctrl，所以默认值在各平台上都是「修饰键 + Space」。它的好处是仍然是空格键，好记，并且和 `Alt+Space` 的习惯接近。

实测（macOS 26.6.2，Electron 44.11.3，真实非 E2E 启动，`globalShortcut.register` 返回值）：

| 候选 | 结果 |
|---|---|
| `Alt+Space` | `false`（被占用） |
| `CommandOrControl+Shift+Space` | `true` |
| `CommandOrControl+Alt+Space` | `true` |
| `CommandOrControl+Shift+N` | `true` |
| `Control+Option+Space` | `true` |

**2. 快捷键存进偏好文件，可在设置里修改。**

`capture-prefs.json` 新增 `accelerator` 字段。旧版文件没有这个字段，读取时回到默认值（兼容）。

修改流程：用户点「修改」，按下新的组合键，界面把它转成加速键字符串，经过同一份格式校验（`packages/shared/src/accelerator.ts`，契约与主进程共用），再交给主进程。

**3. 改键失败时保留原键。**

新键注册失败（被占用）时，原键不动。先注册新键，成功后才释放旧键。反过来写（先释放旧键）会让用户改错或被占用时连原来的也丢，单测 `capture-change.test.ts` 用变异验证过这一点。

**4. 只接受有主键的组合。**

`Space`、`N` 这类没有修饰键的单键会和正常输入冲突，格式校验直接拒绝（`ZZ_INVALID_INPUT`）。只按修饰键时界面继续等待，不保存。

**5. E2E 不占用真实快捷键。**

沿用 0097：E2E 里 `isE2E()` 为真时不调用 `register`，只记下新值（`recordOnly`）。这样开发者机器上跑测试不会抢走自己的快捷键。

## 备选方案

- **保留 `Alt+Space`，只在失败时提示。** 不解决问题：用户仍然无法用它。
- **换成其它单键组合（如 `Cmd+Shift+K`）。** 可行，但 Space 更接近原来的习惯，所以选了 Space 加一个修饰键。
- **不提供修改，只换默认值。** 不同用户的占用情况不同，一个写死的默认值总会有人被占用，所以要允许修改。

## 验证

- 单元测试（`capture-shortcut.test.ts`、`capture-change.test.ts`、`accelerator-validate.test.ts`、`accelerator-capture.test.ts`）：格式校验逐类拒绝；状态机的改键、新键失败保留旧键、改后注销与再启用；偏好的默认值、旧文件兼容、坏数据回默认。
- 变异：`change()` 改成先释放旧键，「新键被占用保留旧键」测试失败；共享校验改成全部放过，直接校验测试失败（5 条）。
- 真实应用（非 E2E）：默认 `CommandOrControl+Shift+Space` 已注册、`Alt+Space` 未注册；改为 `CommandOrControl+Shift+N` 后旧键释放、新键注册；改为 `K` 后仍然生效；关闭开关后注销；非法键 `Space` 被拒。
- 真实应用里：首次打开小窗的冷启动到可见约 293 毫秒；同一次运行中 4 次打开、4 次收起都正确。

## 未验证与已知限制

- **没有用真实按键验证。** 「按下 Cmd+Shift+Space 真的弹出小窗」没有实测。注册成功和主进程状态是实测的，按键到窗口这一段靠同一个回调路径推断。原因与 0097 相同：向系统注入键盘事件被自动模式拦下，没有绕过。
- **Windows 与 Linux 未测。** `CommandOrControl+Shift+Space` 在 Windows 上是否被系统占用未知。
- **首次打开时窗口偶有延迟。** 测试中一次调用后 1.2 秒仍不可见，之后确认是时序（窗口未加载完成），不是功能失效。此次未对冷启动后立即按键的时序做系统性测量。
- **改键后旧键的占用提示只在设置页出现。** 改键失败时界面显示「快捷键没有保存」，但它不说明是哪个软件占用，因为 Electron 不提供这个信息。

## 影响

- 登记：`capture.getPrefs`、`capture.setPrefs` 的输入输出新增 `accelerator`；`capture.setPrefs` 的 `accelerator` 与 `globalShortcut` 都是可选字段，至少一个。
- 手册 04「快速记录」已更新，默认键与限制改写。
- `packages/shared/src/accelerator.ts` 新增（格式规则与默认值）。
