# 0019 ED-03 图片：`writeBinary` 独立通道、宽度走 Obsidian `|300` 语法、灯箱不做缩放

- 状态：已接受
- 日期：2026-11-15
- 关联：ED-03，CORE-01（Vault）、ADR 0006（Markdown 保真）、手册 `04-editor.md` 图片一节

## 背景

ED-01 的映射层能读 `image` 节点，但 schema 里没有 Image 扩展，core 也只有文本 `write`。ED-03 要把三件事补齐：**存图**（粘贴/拖入）、**记宽度**（`|300` 语法）、**看图**（灯箱）。

## 决定

### 1. `writeBinary` 是独立方法，不给 `write` 加 Buffer 重载

`Vault.write` 的语义很重：frontmatter 换行风格、`expected` 版本冲突、`preserveNewline`。图片完全不需要这些。

新方法只做两件事：`mkdir -p` 父目录 → `writeFileAtomic(bytes)`。

**为什么仍要原子写**：图片写到一半被 kill 会留下损坏文件，而 `zznote-file://` 会把它当合法图片返回（浏览器解码失败但状态码 200）。原子写是唯一可靠的做法。

### 2. IPC 用 base64 而不是 Uint8Array

Electron 的 IPC 走结构化克隆，`Uint8Array` 其实能直接传。选 base64 的理由：

- zod 契约里 `z.string()` 比 `z.instanceof(Uint8Array)` 好写，也更容易在日志里截断；
- 体积膨胀 33%，但图片是一次性写入，不是热路径；
- 解码放在主进程（`Buffer.from(base64, 'base64')`），renderer 只管编码。

编码用**分块 btoa**（`0x8000` 一块）：`String.fromCharCode(...bytes)` 在几 MB 的图片上会触发 `Maximum call stack size exceeded`。

### 3. 附件目录：`附件/YYYY-MM/<文件名>`

- **统一 `附件/`**：与笔记同级，用户在 Finder 里一眼能看出哪些是附件；
- **按年月分目录**：单目录上千文件时 macOS Finder 与 git 都很难受；
- **文件名 `粘贴-20261115-143022-<4位哈希>.png`**：时间戳保证按创建顺序排列，4 位哈希避免同一秒内粘贴两张撞名（只精确到秒是不够的）。

Markdown 里写**相对路径**（`附件/2026-11/xxx.png`），笔记在库内移动后仍然有效。

### 4. 宽度用 Obsidian 的 `|300` 语法，塞进 mdast 的 `url`

`![alt](a.png|300)` —— mdast 会把整串当 `url`，所以：

- **正向**：`splitImageWidth(url)` 拆成 `{ url, width }`，width 存进 Tiptap 的 `width` 属性；
- **反向**：width 拼回 `src|300`。

**只在 `|` 后是纯数字时才拆**（`/^(.*)\|(\d{1,4})$/`），否则 `a.png?x=1|abc` 这种带 `|` 的 URL 会被误拆。

不用 HTML `<img width="300">`：那会破坏 Markdown 的可移植性，且 ED-01 的保真管线要额外处理内联 HTML。

### 5. 图片加载只走 `zznote-file://`，不用 `file://`

`ImageLightbox.resolveSrc` 把相对路径拼成 `zznote-file://vault/<relPath>`。renderer 拿不到 `file://`（协议层已拒），而且 `zznote-file://` 有路径守卫。

E2E 里验证这一点时踩了个坑：**`fetch('zznote-file://...')` 被 CSP 的 `connect-src 'self'` 拦住**，必须用 `<img>` 加载（`img-src` 显式放行了 `zznote-file:`）。这恰好证明 CSP 是按预期工作的。

### 6. 灯箱只做「放大看 + Esc 关闭」

不做缩放、旋转、切图、缩略图条。理由：笔记里点开图片是为了**看清内容**，不是浏览相册。做多了反而是负担。

### 7. 粘贴/拖入的处理放在 `editorProps`，不在 `FileHandler` 扩展里

`FileHandler` 扩展的 `onDrop`/`onPaste` 留空（注释说明），实际逻辑在 `editorProps.handlePaste` / `handleDrop`。

原因：两个入口都写会变成两套落盘逻辑，容易不一致。`editorProps` 的钩子能拿到原始的 `ClipboardEvent` / `DragEvent`，更直接。

`handlePaste` 返回 `true` 阻止默认行为——否则 Tiptap 会把图片读成 base64 内联进文档，几 MB 的图会让 Markdown 爆掉。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 给 `write` 加 Buffer 重载 | 文本语义（版本冲突、换行风格）对二进制无意义，容易误用 |
| IPC 直接传 `Uint8Array` | zod 契约与日志都不方便，且体积差可忽略 |
| 图片放笔记同目录 | 附件与笔记混在一起，文件树会变脏 |
| 用 `<img width="300">` HTML | 破坏 Markdown 可移植性；保真管线要额外处理内联 HTML |
| 宽度存 frontmatter | 一图一属性，frontmatter 会爆炸 |
| `file://` 加载图片 | renderer 无此权限（安全基线），且没有路径守卫 |
| 灯箱做缩放/旋转 | 超出「看清内容」的需求，徒增复杂度 |
| 两套落盘逻辑（FileHandler + editorProps） | 必然不一致 |

## 验收（冒烟）

`apps/desktop/tests/e2e/ui-shell.mjs` 第 10 段（`pnpm test:e2e`）：

1. ✅ `vault.writeBinary` 写入 1x1 PNG 到 `附件/2026-11/冒烟图片.png`
2. ✅ 文件**真实落盘**（`existsSync`）
3. ✅ `zznote-file://vault/附件/2026-11/冒烟图片.png` 能被 `<img>` 加载，`naturalWidth === 1`

`packages/editor/tests/mapping.test.ts`（5 个新用例）：`splitImageWidth` 拆解、`|` 后非数字不拆、带宽度往返、无宽度不拼 `|`。

## 影响

**对 CORE-01**：`Vault` 新增 `writeBinary(relPath, Uint8Array)`；IPC 新增 `vault.writeBinary`（关闭 CORE-01 遗留的「图片无法写入」）。

**对其他卡**：

- **EXP-01（导出）**：附件是相对路径，导出 Markdown zip 时要一起打包；导出 HTML 时要转成内联或复制。
- **IMP-02（导入）**：导入的图片应走同一个 `saveImage` 路径。
- **ED-05（双链）**：`![[图片.png]]` 嵌入语法目前只靠原文切片保留，接双链时要把这种写法也映射成 image 节点。
- **RET/索引**：PV-03 的图片正文抽取（OCR）会在 `附件/` 里找图。

## 遗留与风险

- **拖拽缩放手柄没做**：手册 04 要求「拖拽缩放后写成 `|宽度`」。当前 `width` 属性与解析/序列化链路都通了，但**没有 UI 上的拖拽手柄**——用户只能手改源码。这是本卡最大的缺口。
- **HEIC 没支持**：macOS 的截图/照片常是 HEIC，`ALLOWED` 里没有。手册 04 要求「HEIC 在 macOS 上能转换」，需要 `sips` 或 `sharp`，本卡未做。
- **网络图片 URL 没处理**：手册 04 要求「粘贴网络图片 URL 也能保存到附件目录」。当前粘贴 URL 会走默认文本粘贴，不会下载。
- **清理未引用附件没做**：手册 04 列了「清理未引用附件」，需要扫描全库 `image` 节点与 `附件/` 目录做差集。
- **重命名图片同步引用没做**：依赖 CORE-02 的引用更新能力。
- **`附件/` 目录不进文件树**（`isNoteFile` 白名单只放 `.md`），用户看不到附件。这是有意的（避免噪音），但「找图」会不方便。
- `insertImage` 用 `alt` 存文件名去掉扩展名，若文件名含 `|` 会破坏宽度语法（未处理）。
