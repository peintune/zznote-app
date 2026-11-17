# 0062 覆盖安装：新版替代旧版，数据如何迁移

- 状态：已接受
- 日期：2026-11-16
- 决策人：产品方（用户）

## 决定

**新版用同一个 `appId`（`com.taigoodai.znote`）与 `productName`（知周AI笔记），
覆盖安装旧版 v2.6.0。** 不做并存。

理由：旧版用户不必手动卸载、不必认两个图标，升级路径最短。代价是旧版
不可回退（除非重新装回旧包）。

## 覆盖安装安全吗：逐项核对

| 项 | 旧版 | 新版 | 是否冲突 |
|---|---|---|---|
| 应用本体 | `/Applications/知周AI笔记.app` | 同路径 | 覆盖（预期行为） |
| 运行时数据 | `~/Library/Application Support/znote` | `~/Library/Application Support/@zznote` | **不冲突** |
| 笔记文件 | 用户自选目录里的 `.tnote` | 用户选定的 vault 里的 `.md` | **不冲突** |
| 偏好设置 | `Preferences`（各自目录内） | 同左 | 不冲突 |

**结论：覆盖安装不会损坏任何一方的数据。**

两个数据目录不同名，是因为 `appId` 虽相同，但 Electron 的 `userData`
目录名取的是 `productName` 之外的另一个来源——旧版装在 `znote`，
新版在 `@zznote`（取自 package name）。这是巧合但结果有利。

## 关键前提：旧版笔记必须能导入

新版只认 Markdown，旧版存的是 `editor.getJSON()` 直接 stringify 的
`.tnote`（JSON 形态的 ProseMirror 文档）。所以覆盖安装后，**用户的笔记
不会自动出现在新版里**，要走 `IMP-01` 的导入流程（`.tnote` 由 `IMP-03` 支持）。

这条链路原本只有「人造样本」的单测。覆盖安装前用**真实的 7 个 `.tnote`**
跑了一遍（新增 `tnote-real-files.test.ts`），结果：

| 文件 | 大小 | 转换结果 |
|---|---|---|
| `todos.tnote` | 860 B | 147 字符 |
| `周工作.tnote` | 1.7 MB | 1,751,565 字符 |
| `私有化业务系统.tnote` | 40 KB | 4,913 字符 |
| `私有部署技术.tnote` | 11 KB | 2,846 字符 |
| `文档202610261056530.tnote` | 6.2 KB | 953 字符 |
| `patsnap-poc.tnote` | 5.9 KB | 837 字符 |
| `patsnap-private-search.tnote` | 47 B | 0 字符（空笔记） |

全部转换成功，无异常。

### 这次验证抓到的两个真问题

1. **`parseTnote` 返回包装对象不是裸文档**：`{ doc, warnings }`。直接把它
   传给 `renderTnote` 会让 `doc.type` 是 `undefined`，7 个文件全挂。单测
   里写得对，但我第一次写调用代码时凭印象猜了签名——**接口要以读到的为准**。

2. **空笔记不是失败**：`patsnap-private-search.tnote` 内容是
   `{"type":"doc","content":[{"type":"paragraph"}]}`（47 字节），
   转换结果为空字符串。第一版断言「产出必须非空」把合法空文档判成了失败。
   判据要改成「源文档有**非空段落**时才要求产出非空」。

## 后果

- 旧版被覆盖后不可回退，除非重新安装旧包。旧版的笔记文件本身不受影响
  （在用户目录里），所以「回退」始终可行。
- 旧版的 `~/Library/Application Support/znote` 会留成孤儿目录（1.4 MB，
  只有 Electron 缓存，无笔记）。可以安全删除，但不自动删——那是用户磁盘。
- 新版首次启动时 vault 列表是空的（`vaults.json` 在 `@zznote` 里），
  用户需要「打开笔记库」选一个目录，再导入 `.tnote`。

## 给用户的操作步骤

1. 安装新版（覆盖 `/Applications/知周AI笔记.app`）。
2. 首次启动 → 打开或新建一个笔记库目录（Markdown 文件所在处）。
3. `Cmd+Shift+I` 导入 → 选旧版笔记所在目录 → 识别 `.tnote` → 预览变更 → 确认。
4. 确认笔记都在之后，旧版的 `App Support/znote` 可以删掉。

## 未做

- **没有自动迁移向导**：现在要用户自己走「导入」流程。更好的做法是首次
  启动检测到旧版数据目录时主动询问「发现 7 篇旧笔记，要迁移吗」。这需要
  读旧版的目录配置（旧版把最近打开的目录存在 Local Storage 的 leveldb 里，
  解析成本高），或让用户指认目录。属独立的一张卡。
- **版本号仍是 `0.0.0`**：发版流程（`scripts/release.sh`）负责升版本号，
  这次为验证打包链路没有动它。正式发布前要按流程升。
