# 0014 UI-01 应用外壳：renderer 改用 Vite + Vue，自绘组件不引入 UI 库

- 状态：已接受
- 日期：2026-11-15
- 关联：UI-01，手册 `01-architecture.md` 技术栈表、`13-legacy.md` 的 C3、`docs/DESIGN.md`

## 背景

M0-02 的 renderer 是 esbuild 打成的单文件 IIFE，只够渲染三行欢迎文本。UI-01 要交付**完整应用外壳**：笔记库切换、文件树、多标签页、右侧面板、设置页、主题、i18n。IIFE + 手写 DOM 已经撑不住。

同时手册 01 的技术栈表写的是「Vue 3 + Pinia + vue-router（hash）+ Tailwind」，但没说明 UI 组件库；旧仓库用的是 Element Plus（843 个 `<el-*>` 标签），手册 13 的 C3 已把它列为「搬不动的冲突」。

## 决定

### 1. renderer 改用 Vite，主进程/preload/worker 仍用 esbuild

- **renderer → Vite 8**：需要 SFC 编译、HMR、CSS 处理、tree-shaking；
- **主进程 / preload / worker 保持 esbuild → CJS**：它们是 Node 产物，带 `electron` 等外部依赖，Vite 在这里没有优势，反而要处理 target 与 external 的差异；
- 两者在 `scripts/build.mjs` 里串联：esbuild 并发跑三个 Node 入口，然后 spawn 一次 `vite build`。

`base: './'` 是必须的——Electron 用 `file://` 加载 `dist/renderer/index.html`，绝对路径 `/assets/...` 会 404。

### 2. 不用 vue-router

外壳是**单视图 + 设置覆盖层**：没有 URL、没有前进后退、没有深链需求。引入 vue-router 只会带来 hash 与 CSP 的额外复杂度，收益为零。设置页用 `v-if` 覆盖在笔记区上。

### 3. 不用 Tailwind，不用任何 UI 组件库

- **不引 Tailwind**：设计 token 已经是 CSS 变量，全部样式都是「读 token」；utility class 会让模板可读性明显下降，且和 scoped CSS 是两套心智。
- **不引 Element Plus / Naive / Ant**：旧版 843 个 `<el-*>` 标签正是手册 13 的 C3 冲突；本卡需要的交互只有「图标按钮、输入框、下拉、分段控件、标签页、树」，**自绘 5 个基础组件的成本低于适配任何库**，且能完全贴合 token。

### 4. 图标用内联 SVG path 表

替代旧版 remixicon 图标字体（153 处使用，需要额外字体文件与网络/打包资源）。`ZzIcon.vue` 维护一张 `name → path` 表，20 个图标一张表，比 20 个组件文件更好维护。

### 5. i18n 只做中文 + 占位替换

`createTranslator` 只实现 `{name}` 替换。不做复数、RTL、懒加载——界面语言只有中文。真要多语言时替换这个模块，不提前引入复杂度。

### 6. 新增 `app.pickDirectory` IPC 通道

目录选择必须由主进程 `dialog.showOpenDialog` 完成：renderer 无 Node 权限，也不该直接接触文件系统（AGENTS.md 规则 1、3）。返回 `{ path: string | null }`，取消时为 `null`。

### 7. 类型检查引入 `vue-tsc`

`tsc` 不解析 SFC。`scripts/check-types.mjs` 里 desktop 项目改用 `vue-tsc`（tsc 超集，对纯 `.ts` 行为一致），根项目仍用 `tsc`。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 继续用 esbuild IIFE 手写 DOM | 外壳有 7 个区域、3 层状态，手写 DOM 的 diff 逻辑会失控 |
| 用 electron-vite | 它会把主进程也纳入 Vite 管线，要重写现有 esbuild 配置与 E2E 假设；当前只需 renderer 一个环节用 Vite |
| 引 vue-router | 单视图无路由需求，只增加 hash 与 CSP 复杂度 |
| 引 Element Plus | 843 个标签的适配成本 + 与 token 体系冲突（手册 13 C3） |
| 引 Tailwind | token 已覆盖全部样式需求，utility 降低可读性 |
| 用 remixicon / iconfont | 需要额外字体资源；内联 SVG 按需渲染、无请求 |

## 验收（冒烟）

`apps/desktop/tests/e2e/ui-shell.mjs`（`pnpm test:e2e` 第五组）：

1. ✅ Vue 外壳挂载，`.shell` 与 `.titlebar` 存在
2. ✅ 侧栏列出笔记库根目录的 `note.md` 与 `sub/`
3. ✅ 点击文件 → 出现 `.tab.active` → 编辑区载入 `# 我的笔记 / 正文第一段。`
4. ✅ 修改内容 → 标签出现未保存圆点（`.tab .dirty`）

其余验证：`pnpm build`（esbuild + vite）、`pnpm check` 六步、`pnpm check:types`（tsc + vue-tsc）、`pnpm test` 全绿。

## 影响

**对手册 01**：技术栈表「界面」一行的 `vue-router（hash 模式）+ Tailwind` 已与实现不符（本卡未用两者），
建议改为「Vue 3 + Pinia；不用 vue-router 与 Tailwind，理由见 ADR 0014」。本卡未改手册 01（留给合并时统一修订）。

**对其他卡**：

- **UI-02（文件树）**：本卡已实现文件树主体（`stores/tree.ts` + `FileTreeNode.vue` + 侧栏过滤），
  UI-02 只需补上下文菜单（新建/重命名/删除）、拖拽移动、键盘导航。
- **ED-02（编辑器 UI）**：`NoteEditor.vue` 目前是 textarea，替换编辑部分即可，
  读/写/版本冲突/保存态的数据流可保留。
- **RET-01（搜索）**：`stores/tree.ts` 的过滤已能给「文件名子串匹配」，全文搜索需接 `index.*` IPC（RET-01 自建）。
- **PV 系列**：`NoteEditor.vue` 的 `v-else` 分支是查看器的插入点。
- **PLT 系列**：设置页的「通用/编辑器/索引」三节是空占位，待各卡填充。

## 遗留与风险

- **`docs/DESIGN.md` 与 token 需同步维护**：改 token 前先改文档，否则两者会漂移。
- **未做侧栏拖拽调宽**：`ui.setSidebarWidth` 已就绪（含 180–400 限制），但缺少拖动把手；UI-02 补。
- **标签页无「关闭其它/右侧」菜单**：`closeOtherTabs` 已在 store 里，缺 UI 入口。
- **大纲点击不跳转**：`AppPanel.vue` 已解析出标题与行号，但要跳到编辑器具体行需要 ED-02 的编辑器 API。
- **`vue-tsc` 增加了类型检查耗时**（约 +2s）；若后续变慢，可改为只在 `pnpm check` 里跑、`pnpm check:types` 跳过 SFC。
- 设置项全部存 localStorage，**不进主进程配置**；跨设备的配置同步属于 PLT 系列。
