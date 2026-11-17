# 13 旧代码盘点

## 已知安全事故（M0 第一天处理，人工执行）

| # | 问题 | 位置 | 处理 |
|---|---|---|---|
| S1 | Tiptap Pro 私有源 token 明文提交进 git | `kepler_web/README.md:59`、`kepler_web/.npmrc:2`、`tailingai_desktop-test/.npmrc:2` | 到 Tiptap 后台**吊销**；新仓库不再使用 Tiptap Pro；旧仓库如果还要继续存在，用 git-filter-repo 清理历史 |
| S2 | 主窗口 `nodeIntegration:true` + `contextIsolation:false` + `webSecurity:false`，同时加载第三方 51.la 脚本 | `tailingai_desktop-test/main.js:22-24`、`web/index.html` | 新版按 01 的安全基线重写；旧版如果还要发补丁，至少先移除 51.la |
| S3 | IPC 可以读、写、删任意路径；`shell.openExternal` 和 `openPath` 接受任意参数 | `main.js:232-461` | 新版用路径守卫和白名单 |
| S4 | 原始 machineId 被上传，还写进了日志 | `main.js:449-453` | 新版改成加产品前缀的 sha256（10） |
| S5 | 登录时密码放在 URL 参数里 | `LoginRegister.vue:200,251`、`ChartGpt35.vue:1631,1683` | 新版改用邮箱验证码，没有密码 |
| S6 | AI 返回内容直接写进 `innerHTML`；用 `eval` 解析 localStorage | `AISuggestion/Extenstion.js:44`、`TiptapEditor.vue:1194`，`eval` 约 15 处 | 新版禁止这两种写法（02） |
| S7 | 试用期和激活状态只在客户端判断 | `global.js:4`、`NoteView.vue:680` | 新版用服务端签名授权（10） |
| S8 | 生产服务器裸 IP 写在注释里 | `kepler_web/src/global/global.js` | 新版不连旧后端 |

## 架构现状（为什么要重写，而不是渐进改造）

- 前端 `kepler_web`：约 9.4k 行。几个巨型组件：`ChartGpt35.vue` 2179 行、`TiptapEditor.vue` 1834 行、`NoteView.vue` 1518 行。登录注册逻辑写了三遍。通过 `isDataFromLocalFile` 开关同时支持 Web 和 Electron 两种模式。
- 桌面端 `tailingai_desktop-test`：`main.js` 493 行。`web/` 里的前端构建产物是手工拷贝进来的；forge 和 electron-builder 两套打包工具并存；Electron 24 已经停止维护；没有签名，没有测试。
- 存储：`.tnote` 是 Tiptap JSON 格式，用户数据带不走。
- AI：后端代理 gpt-3.5，Prompt 在服务端；只有写作模板；Tab 补全靠 WebSocket 推流；限流在客户端做。
- 结论：业务逻辑很少，安全和结构上的问题很多，**直接重写成本更低**。旧代码只用来参考交互和功能。

## 复用原则：端口化，不是照搬

旧仓库不是「可以直接搬的代码库」，是**功能与交互的参照物**。新仓库与旧仓库有三处**不可调和的选型冲突**，决定了所有旧组件都必须经过一轮重写才能进新仓库。开工前先读下表对应的旧文件，把**逻辑**搬过来、按新栈重写**模板**，收益最大、风险最低。

### 三处选型冲突（决定了「搬不了」的部分）

| # | 冲突 | 旧仓库 | 新仓库 | 结果 |
|---|---|---|---|---|
| C1 | **Tiptap 2 → 3，且必须去掉 Pro** | `@tiptap/core@2.1.12` + 6 个 `@tiptap-pro/*`（`details`、`emoji`、`file-handler`、`mathematics`、`table-of-content`、`invisible-characters`），私有源 token 已泄露（S1） | Tiptap **3.34.0**，六类能力全部用 MIT 官方包（ADR 0007），**禁止任何 `@tiptap-pro/*`** | 依赖 Pro 的代码**不能搬**。`TiptapEditor.vue` 1834 行里大部分属于此类，只能按新包重写 |
| C2 | **编辑器数据流方向相反** | `editor.getHTML()` → `turndown` → Markdown（`Editor.vue:196-204`） | remark 原文切片：未编辑块 `md.slice(start,end)` 原样输出（ADR 0006）；`turndown`/`getHTML` 路线做不到逐字节保真 | 序列化路径**必须重写**，且这是 ED-01 的核心工作量，不是可选项 |
| C3 | **UI 框架不同** | **Element Plus**（843 个 `<el-*>` 标签）+ 16 个选项式 API 组件 + remixicon（153 处） | Vue 3 组合式 + Tailwind，**未选 Element Plus** | 组件要搬，等于把 `<el-row>/<el-col>` 手改 flex、`<el-dialog>` 改自绘弹层。搬 661 行的文件树，改造成本可能超过重写 |

> 判断一个旧文件值不值得搬，先问三个问题：**它依赖 Pro 吗？（C1）它的数据流经过 HTML/turndown 吗？（C2）它是 Element Plus 模板吗？（C3）** 三个都是「是」，就只借逻辑不借代码。

### 逐卡复用映射

| 卡号 | 看哪个文件 | 搬什么 | 扔什么 / 注意 |
|---|---|---|---|
| **ED-01** | `components/TiptapEditor.vue:383-423` | 扩展清单与配置参数（用哪些扩展、`StarterKit.configure` 关掉了哪些、`CodeBlockLowlight` 的低亮配置） | 全部 Pro import；`getHTML()`/`turndown` 路径；`eval` 解析（S6，约 15 处） |
| **ED-01** | `components/MenuBar.vue:260-420` | 工具栏的**命令清单**（每个按钮对应哪条 `editor.chain()` 命令、`isActive` 判定条件） | 模板层（`<el-dropdown>` 结构）；直接改成命令注册表 + 自绘菜单 |
| **ED-01** | `views/note/Editor.vue:1-70` | 状态栏信息项（更新时间、保存状态圆点、字符数） | `turndown` 导出；`html2canvas`+`jsPDF` 的 PDF 方案（截图拼页，质量差，EXP-01 换 `printToPDF`） |
| **ED-02** | — | 无（旧版无源码模式） | — |
| **ED-03** | `components/imageresize/` | NodeView 缩放交互思路：`width`/`height` 属性怎么写回节点 | 用 `vue3-draggable-resizable`（旧代码注释自己写着「没用了，用官方的」）；旧版存 `width: '80%'` 百分比，新仓库按 04 要 `\|宽度` 语法 |
| **ED-04** | `TiptapEditor.vue:555-700` | 拖拽手柄、详情块、公式的**交互形态**（怎么触发、怎么编辑） | Pro 包；ED-04 直接按 ADR 0007 的 MIT 包重做 |
| **UI-01** | `views/note/NoteView.vue:278-437,1029` | 多标签页管理逻辑：**「已有则激活，否则新增」**的 tab 去重与激活；最近打开 | `el-tabs` 模板；`isDataFromLocalFile` 这个双模式开关（新仓库只有 Electron） |
| **UI-01** | `views/note/WelcomeView.vue` | 欢迎页的信息架构（最近打开列表、新建入口、引导） | Element Plus 模板 |
| **UI-02** | `components/FileTree.vue`（661 行） | **只搬逻辑**：懒加载 `loadNode`、`allowDrop`/`allowDrag` 的落点规则、`filterNode` 过滤、右键菜单的项与可用条件、按扩展名分图标、就近改名 | 整份 `<el-tree>` 模板；`node-key` 用绝对路径（新仓库用相对路径 + 路径守卫） |
| **PV-03** | `NoteView.vue:362-413` | `@vue-office/docx｜excel｜pdf` 三件套的**接入方式**（传什么、怎么拿 URL） | 在新仓库里必须走 `zznote-file://` 协议取文件，不能给 renderer 绝对路径 |
| **EXP-01** | `views/note/Editor.vue:193-259` | 导出菜单的项与交互；HTML/长图两条路径 | PDF 的 `html2canvas` 截图方案；Word 导出（`Editor.vue:255` 调了没 import 的 `htmlDocx`，**旧版必崩**） |
| **AI-03** | `TiptapEditor.vue:180-285` | 8 个写作模板的**字段定义**：大纲（主题）、头脑风暴（主题）、营销方案（产品名+要求）、自由写（prompt）、旅游计划（目的地）、竞品分析（产品名）、小红书（产品名）、万字全文（主题+章节数+要求） | 每个模板一个 `el-dialog` 的实现；Prompt 正文在旧后端，需重写 |
| **AI-04** | `TiptapEditor.vue:901-913,1305`、`AISuggestion/` | ghost text 的**交互约定**：灰色内联文本、Tab 接受、Esc 放弃 | `node.innerHTML = node.attrs.text`（S6，XSS 风险）；改用 Decoration 实现（04） |
| **ED-06** | `main.js:142-202` | 全局快捷键注册、托盘菜单、快速唤起小窗的窗口参数 | 主进程代码（旧版无安全边界，S3） |
| **IMP-03** | 旧版数据目录 | `.tnote` = **Tiptap JSON**（`main.js:262` 的 `file.replace('.tnote','')`），是迁移的输入格式 | 旧的文件读取 IPC（无守卫、出错不 resolve，13 章 bug 清单已记） |
| **REL-03** | `icons/`、`src/assets/logo.svg` | 品牌资产：`icon.icns` / `icon.ico` / `icon.png` / `192x192.png` / `logo.svg`，可直接用于打包与官网 | 微信/公众号/收款二维码等运营图 |
| **PLT-02/03** | `LoginRegister.vue`、`global.js:4`、`NoteView.vue:680` | 免费试用与激活的**流程形态**（15 天试用、购买链接位置） | 整份实现：密码放 URL（S5）、状态只在客户端判断（S7）、短信登录、卡密。新方案走服务端签名授权（10） |
| **RET-01** | `NoteView.vue:21` | — | 旧搜索框**没有逻辑**（13 章 bug 清单），无参考价值，直接按 08 实现 |

## 丢掉的

- ChatGPT 对话页（`views/chatgpt/`）和远程 AI 窗口（chatai.taigoodai.com）：由"问笔记"面板和 MCP 替代。
- Web 模式和 `/api/note/*` 云端笔记接口。
- 激活码、短信登录、15 天试用、卡密购买链接。
- 没用到的依赖：@tiptap/react、styled-components、mavon-editor、novel-vue、@kangc/v-md-editor、marked、headlessui、heroicons、tippy.js、vue-demi、webpack、cnpm 等，以及 Tiptap Pro 的全部包。
- forge 配置、nsis 手写脚本、`package.json-bk`、`package-lock.json-bk`、`src/file/handle-file.js`。
- **Element Plus 与 remixicon**：新仓库不选 Element Plus（见 C3），图标改用内联 SVG 组件。

## 旧版已知 bug（新版不能再出现）

- 导出 Word 一定报错（`Editor.vue:255` 调用了没有 import 的 htmlDocx）。
- 润色、精简等 AI 按钮是假的（`TiptapEditor.vue:66-98`）。
- 搜索框没有逻辑（`NoteView.vue:21`）。
- 读文件出错时 Promise 永远不 resolve，界面一直卡住（`main.js:349-358`）。
- 重命名时用 `replace` 拼路径，路径里有同名片段就出错（`main.js:375`）。
- 删除逻辑会重复 resolve（`main.js:296-322`）。
- 图标路径写成了 `'ions/icon.ico'`（`main.js:29`），托盘图标用相对路径，打包后失效。
- AI 类型名拼写不一致：`wanziquanwen` 和 `wangziquanwen`（`TiptapEditor.vue:285,1103`）。
