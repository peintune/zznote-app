# 0054 UI-03 侧栏改版：让开系统按钮、拖拽调宽、文件操作补齐

- 状态：已接受
- 日期：2026-11-15
- 任务卡：UI-03（人工反馈驱动，UI-01/UI-02 的迭代）

## 背景

第一版外壳能跑通，但真实用起来有三个问题（人工测试反馈）：

1. **样式粗糙**：正文不限宽，宽屏一行到 1000px+；列表项的 UA 外边距没清，
   项间距比段间距还大；侧栏底色和主内容同为 `--zz-bg-surface`，两块区域糊在一起。
2. **右键菜单内容太少**：只有「重命名 / 删除」两项，且写的是「删除」。
   旧版（`../kepler_web` 的 `FileTree.vue`）有「系统打开 / 显示所在目录 / 删除到回收站」。
3. **左上角的侧栏开关被 macOS 红黄绿按钮压住**（截图证据：按钮落在按钮组后面）。
4. 目录选择在顶部一行挤着 7 个图标按钮，找不到；侧栏宽度写死 260px 不能调。

## 决定

### 1. 删除 = 移动到回收站，菜单里**不出现「删除」二字**

硬性规则 12 要求删除走系统回收站。文案上写「删除」，用户会以为是永久删除；
写「移动到回收站」才对得上实际行为。**不提供永久删除入口**：真需要时用户去
Finder 里清空废纸篓，那是系统的职责，不是笔记应用的。

### 2. 「系统打开」拦截可执行文件

`shell.openPath` 会真的运行 `.sh` / `.app` / 任何有执行位的文件。规则 6 要求
「可执行文件要先确认」——这里没有确认对话框，所以直接拒绝（`ZZ_INVALID_INPUT`），
理由写进错误信息。判定逻辑抽到 `main/executable-guard.ts`，因为它要能单测；
留在 `vault-ipc.ts` 里一 import 就拉进 electron。

判据是**后缀 ∪ 执行位**：只判后缀会漏掉下载来的无后缀二进制（0755），
只判执行位会漏掉 Windows 的 `.exe`（在 Windows 上 `mode` 没有执行位语义）。

### 3. `revealInFolder` 分文件/目录两种语义

- 文件 → `shell.showItemInFolder`（在 Finder 里**选中**它）
- 目录 → `shell.openPath`（**进到**目录里）

两者混用会让「显示所在目录」在一个目录上表现为「打开了它的父目录」。
库根（`relPath: ''`）走 `openPath`。

### 4. macOS 安全区用 CSS 变量，平台判定在挂载前完成

`titleBarStyle: 'hidden'` 下红黄绿固定在左上（`trafficLightPosition: 16,16`），
按钮组宽约 70px。新增 `--zz-traffic-light-width`：默认 0，`html[data-platform='darwin']`
时为 78px，标题栏用它做 `padding-left`。

平台判定放 `main.ts` 顶部用 UA 同步完成，而不是等 `app.getInfo()`：
异步拿到再布局，标题栏会先左后右跳一下。Electron 的 UA 一定含
`Macintosh` / `Windows` / `Linux`，同步判断是可靠的。

### 5. 目录选择沉到侧栏底部，顶部只留「对当前库动手」的动作

旧版就是这个位置（左下角一个目录名按钮 + 一个更多按钮）。理由：

- 目录切换是低频动作，不值得占顶部一行；
- 顶部要和 macOS 窗口按钮抢位置，底部永远稳定；
- 顶部留给高频动作（新建、日记、收集、历史、刷新、搜索）。

底部弹出菜单向上弹（`PopMenu` 的 `direction="up"`），并额外容纳「显示当前目录」
「复制目录路径」——这两个动作旧版放在「更多」里，跟目录本身放一起更直觉。

### 6. 侧栏拖拽调宽用 pointer 事件 + `setPointerCapture`

`mouse*` 事件在鼠标拖出侧栏边界（进入编辑器区域）后会丢事件，表现为「拖到一半卡住」。
pointer + capture 没有这个问题。

宽度存在 `ui.sidebarWidth`（已有 180–400 的 clamp 与 localStorage 持久化，
UI-01 就写好了但一直没人用）。手柄是 5px 的 absolute 元素，不占布局宽度，
双击复位 260px。

**不做视觉把手**（DESIGN.md 原本写了「不做侧栏拖拽调宽的视觉把手」）：
只让鼠标悬停变 `col-resize`，拖拽中把边界线染成品牌色。这条设计约定保留。

### 7. 契约拆文件：`ipc.ts` 到 400 行上限了

UI-03 加两个通道后 `packages/shared/src/ipc.ts` 到 408 行，撞上规则 15。
把 `vault.*` 全部搬到 `vault-contracts.ts`（连同 `RelPath` / `FileVersionSchema`
等被 index.* 复用的基础 schema），主文件只剩汇总与 `app.*`，212 行。

## 后果

- **正文限宽 760px**：约合 38 个汉字/行。窄窗口（< 800px）时自动收缩到全宽。
  源码视图同步改 padding，切模式时正文左边界不跳。
- **侧栏底色改成 `--zz-bg-canvas`**：与主内容（surface）拉开一层，靠 1px 描边分隔。
  这是 DESIGN.md 的「层级规则」，第一版实现漏了。
- **侧栏 `overflow: visible`**：底部弹出菜单是 absolute 定位，`hidden` 会裁掉它。
  纵向滚动由内部 `.body` 自己管，不会溢出整栏。
- 新增一组 i18n key：`treeMoveToTrash` / `treeOpenExternal` / `sidebarOpenFolder` 等；
  删掉 `treeDelete`（已被 `treeMoveToTrash` 取代）。
- `PopMenu.vue` 与 `ContextMenu.vue` 并存：一个贴按钮弹出（工具条场景），
  一个跟随鼠标（右键场景）。共用 `MenuItem` / `PopMenuItem` 两种形状，
  区别只在 `checked`（弹出菜单需要）与 `hint`（右键菜单要显示快捷键）。

## 验证

- `pnpm check` 六步全过（ESLint 433 warnings 为既有基线，0 errors）。
- `apps/desktop/tests/executable-guard.test.ts`：7 条，覆盖后缀判定、执行位、
  目录不误判、不存在路径不抛异常。
- `apps/desktop/tests/e2e/ui-shell.mjs` 新增第 8 段：菜单项文案与顺序、
  越界路径被拒（`ZZ_PATH_OUTSIDE_VAULT`）、`.sh` 被拒（`ZZ_INVALID_INPUT`）、
  拖拽 +100px 生效、双击复位 260px、底部菜单不溢出窗口顶部。
