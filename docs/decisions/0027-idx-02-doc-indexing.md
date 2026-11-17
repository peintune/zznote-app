# 0027 IDX-02 文档正文进索引

- 日期：2026-11-15
- 状态：已接受
- 相关：ADR 0025（PV-03）、ADR 0026（IMP-02）、手册 03

## 背景

ADR 0025 与 ADR 0026 都记了同一个遗留：**`extractText` 没接进索引**。IDX-01 的 `indexer.indexOne` 只对文本类文件（md/html/文本/代码）切块，docx/xlsx/pptx 的 `kind` 被识别为 `docx`/`xlsx`/`pptx`，但**正文完全不进索引**，只有文件名能搜到。

IMP-02 把 OOXML 解析下沉到 `core` 后，`index` 已经能拿到 `extractByExtension`，依赖障碍解除。本卡把它接上。

## 决策

### 1. 抽取在 `indexOne` 里做，不预生成旁路文本

`indexOne` 原本：

```
kind = kindOf(path)
content = isTextKind(kind) ? readFile(utf8) : ''
hash = sha256(content)
chunks = content ? 切块(content) : []
```

改成：

```
content = isTextKind(kind) ? readFile(utf8) : ''
extracted = isOfficeKind(kind) ? extractOfficeText(absolute, kind) : ''
indexedText = extracted || content
hash = indexedText ? sha256(indexedText) : `bin:${size}:${mtime}`
chunks = indexedText ? 切块(indexedText) : []
```

不预生成 `xxx.txt` 旁路文件的原因：那会往用户的笔记库里写他们没创建过的文件，而且与源文件不同步（改了 docx 忘了重抽）。抽取应当是索引的一部分，随时可从源重建。

### 2. 二进制的 hash 用 `size:mtime`，不读整个文件

第一版实现是「抽不出文本就 `readFile` 算字节 hash」，理由是「换了一张图但 hash 不变」。E2E 立刻暴露了代价：批量导入含图片时，每个图片都被完整读一遍算 hash，纯 IO 浪费，而且让索引更新明显滞后（表现为「导入完 30 秒还没进索引」）。

改成 `bin:${size}:${mtimeMs}`：mtime 精度到毫秒，覆盖「文件被替换」这个真实场景。要防的是「同大小同 mtime 但内容不同」，那需要人为保持 mtime，不是正常使用路径。

### 3. 抽不出正文的文档降级为「只有文件名」

`extractOfficeText` 捕获所有异常返回空串。损坏的 docx 不会让整个索引失败，它仍然进 `files` 表（`kind: 'docx'`、`title` 正常），只是没有 chunk——**全文搜不到，但 `searchFileNames` 找得到**。

这是有意的语义：文件「存在」和「可全文检索」是两件事，前者不该因为后者失败而丢失。

### 4. `kinds.ts` 独立成文件

`indexer.ts` 加了抽取逻辑后到了 438 行（超 400 上限）。把「扩展名映射 + 类型判定 + 正文抽取」抽到 `kinds.ts`：

- 这些是纯映射与纯 IO+解析，与「索引流程」（遍历、进度、增量、取消）正交；
- 独立后可以直接对着扩展名表 review，不用在 400 行里翻。

`kindOf` 仍从 `indexer.ts` 转出——外部（测试、UI 的类型分派）一直从这里取，不该因为内部重构改调用方。

## 验证

- 单测：`packages/index/tests/doc-indexing.test.ts` **7 个**
  - docx 正文可搜（「价款」只出现在 docx 里）、docx 有 chunk
  - xlsx 单元格文字可搜（「折扣率」来自 `sharedStrings`）
  - pptx 幻灯片文字可搜
  - 损坏的 docx：`search` 为空但 `searchFileNames` 能找到（降级语义）
  - 图片换内容后索引仍正常（不因 hash 策略崩溃）
  - md 与 docx 共存时各自走对切块路径
- E2E：`apps/desktop/tests/e2e/import.mjs` 第 13c 组——导入 docx 后全文搜索「某某公司」命中 `导入/docx-test/合同.md`
- 全仓：`pnpm test` **55 文件 690 测试**；覆盖率 **92.19/81.63/94.54/94.98**；`pnpm check` 六步全绿；`pnpm test:e2e` 8 组全绿。

## E2E 写法上的一处修正

第一版用 `page.waitForFunction` 分两步等（先等 `files > 0`，再等 `search` 命中）。结果「等到了又没了」——因为每轮轮询都是一次跨进程 IPC，多次调用与 worker 的全量重建交错，时序难以判断。

改成**在一次 `page.evaluate` 内循环**（60 次 × 500ms），只发一次 IPC，拿到稳定结果就返回。同时把等待条件从「files > 0」（seed.md 时已成立，等于没等）改成「索引里有 `合同` 这个文件」。

教训：**E2E 里的等待条件必须是「具体事实」，不能是「大概就绪」**；而轮询本身也会改变被测系统的状态，跨进程轮询尤其如此。

## 遗留

- **PDF 仍不进索引**：抽取需要 `pdf.js` 级别的实现（ADR 0026 决策 4）。PDF 目前只有文件名可搜。
- **HTML 未走抽取**：`kind === 'html'` 仍按文本读原文切块，标签会进索引（`<div>`、`class=` 之类出现在命中片段里）。应该用 PV-02 的 `htmlToMarkdown` 或至少 `stripTags` 先去标签。这是一处真实的索引质量问题。
- **抽取出的大文本没有长度上限**：一个 200 页的 docx 会切出几百个 chunk。手册 05 对代码类有「截断到 200KB」的要求，文档类也应该有。
- **没做抽取结果缓存**：每次全量重建都要重新解压所有 docx。对 1000 个 docx 的库，重建会明显变慢。
