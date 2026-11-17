# 0046 IMP-06 语雀 lakebook 导入：tar 手写解包、双层 meta、readNote 注入

- 状态：已接受
- 日期：2026-11-15
- 任务卡：IMP-06（依赖 IMP-02）

## 背景

手册 06 对 IMP-06 的要求是「先调研导出格式，写 ADR，再实现」。本轮完成了调研（语雀官方开发者文档：lakebook 格式说明 + lake asl 格式说明）并实现了 `.lakebook` 的完整导入。

## 调研结论

| 来源 | 格式 | 决策 |
|---|---|---|
| 语雀知识库 | `.lakebook`（tar 包，内含 `$meta.json` + `${slug}.json`） | **实现**（`yuque-importer.ts`） |
| 语雀 Markdown 导出 | md zip | 走现有 `markdown` 导入器（zip 解压属主进程） |
| 飞书文档 | 用户导出的 docx 或 md | 走现有 `docx` / `markdown` 导入器（手册原文即此策略），界面给引导说明 |
| 有道云笔记 | 官方导出（docx/md） | 同上；无法导出的格式（如 `.note` 旧格式）提示用户先在官网转 md |

## 决定

### 1. `.lakebook` 是 tar 不是 zip

语雀开发者文档明确：`.lakebook` 是 tar 包（可能 gzip）。tar 的 ustar/pax 头解析约 80 行（512 字节块、八进制 size、NUL 结尾字符串），手写比引 `tar` 库再写 ADR 论证更轻——与 exporters 手写 zip（ADR 0031）同一权衡。gzip 用 Node 内置 `zlib.gunzipSync`。

**防炸弹**：`untar` 内置条目数与累计字节上限（默认对齐 `LIMITS` 的 10 万 / 5GB），超限抛错而不是 OOM。

### 2. `$meta.json` 是双层 JSON

外层 `{"meta": "..."}` 的 `meta` 字段值本身是一个 JSON **字符串**，要解两次。`tocYml` 是 YAML 文本，但结构是 `- key: value` 的扁平列表（层级靠 `level` 与 `parent_uuid` 字段而非缩进），逐行解析即可，**不引 YAML 库**。

### 3. 目录树用 `parent_uuid` 链构建，`level` 字段兜底

- `type: TITLE` 是分组标题（没有文档），转成目录；
- `type: DOC` 转成笔记；DOC 有子文档时它**既是笔记也是目录**，子文档路径前缀 = 父路径去掉 `.md`；
- toc 里 DOC 的 `url` 找不到对应 `${slug}.json` 时告警（导出不完整），不静默丢条目；
- toc 之外的文档（已删但仍在导出）平铺到顶层并告警。

### 4. 正文走 `body_html`，lake asl 不做

`body_html` 是 Lake 的 HTML 序列化，现有 `htmlToMarkdown` 管线直接可用。`body_asl`（Lake 原生 JSON）还原度更高，但卡片类型有 40+（ne-table、ne-codeblock、画板、数据表…），在拿到真实样本前实现它是盲写。ADR 遗留里记录。

**表格/数据表文档**（`body_asl` 含 `ne-table`/`laketable`）生成提示文案而不是空文件——用户至少知道这篇为什么是空的、该去哪看。

### 5. 引擎加 `readNote` 注入（框架级改动）

`.lakebook` 的文档在 tar 包**内部**，源目录里没有 `${slug}.json` 文件。引擎的 `writeItem` 默认 `readText(item.source)` 会 ENOENT。

`ExecuteOptions` 新增 `readNote?: (item) => Promise<string | null>`：返回源文本（或 null 跳过）。这是与 `transformNote` / `writeAttachment` 同类的注入点，框架不感知 lakebook 的存在。

**第一版的语义缺陷**（单测抓到）：`readNote` 按「body 非空」返回，表格文档的 `body_html` 本来就是空的 → 被当跳过 → 表格文档从结果里消失。修正为按「文档存在」返回。

### 6. 图片保留语雀 CDN 链接

`body_html` 里的图片是 `https://cdn.nlark.com/...`。纯逻辑层不下载（与 IMP-05 的 `fetchImage` 同一模式，下载属主进程注入）；且语雀 CDN 的防盗链行为需真实样本验证，现在改写链接反而是赌。

## 验证

- `pnpm check` 六步全过
- `packages/importers` 227 条（新增 lakebook 15 条：tar 解包 3 / meta 与 toc 3 / 文档解析 2 / 组装 3 / 导入器 4）

fixture 按语雀官方文档手写（含手写 ustar 打包器），覆盖：目录条目跳过、gzip、条目炸弹、双层 JSON、引号值、DOC 缺失告警、目录树路径、表格文档提示、子目录形态的源。

单测抓到的 3 个实现缺陷：
1. **`buildTocPaths` 的 DOC 双重身份处理错**：子文档路径前缀直接用了父的 `dir` 而不是父的完整路径（第一章下的第二篇跑到顶层）。
2. **`locateLakebook` 只列根目录**：用户选「下载文件夹」时找不到里面的 `.lakebook`（ENEX 的 `locateEnex` 同样只列根，但那里场景是「选了 .enex 文件」）。语雀场景改成递归找。
3. **表格文档被静默跳过**（见决定 5）。

## 遗留

- **真实样本验证**：fixture 按官方文档手写。真实导出里可能有：tar 的 pax 长路径头、`body_asl` 的新卡片类型、`$meta.json` 的额外字段、多知识库合并导出。
- **lake asl 未实现**（还原度更高的路线）：需要真实样本看 40+ 卡片类型的实际分布，先做覆盖率最高的 10 种。
- **图片下载未接**：CDN 防盗链行为未知，主进程侧注入 `fetchImage` 后接。
- **飞书/有道的界面引导**：复用现有导入器是手册策略，但导入向导里没有「飞书→选 docx」的引导文案（属界面）。
- **语雀导出 200 篇上限**：超过时语雀会拆分导出，用户拿到多个 `.lakebook`。当前导入器对「目录里有多个 lakebook」报错让用户逐个选——将来可以做批量队列。
