# 0023 IMP-01 导入框架

- 日期：2026-11-15
- 状态：已接受
- 相关：手册 06「导入与导出」

## 背景

手册 06 定义了统一的导入流程：选来源 → 选目标 → 预览计划 → 执行 → 报告。IMP-01 交付框架，IMP-02~06 在此之上加各来源的格式转换。

本卡同时交付 `markdown` 导入器作为**参考实现**——只交付接口定义和空注册表，等于没验证框架能不能跑通。

## 决策

### 1. `scan` 不写盘是硬约束，不是建议

手册说「`scan` 只做分析，不写任何文件」。这条约束的价值在于：**预览成为真正安全的操作**。用户可以反复扫描、比对不同目标目录、改冲突策略，笔记库始终不变。

因此：

- `scan` 与 `run` 是**两次独立调用**，`run` 内部**重新 scan 一次**，不复用 renderer 传回的旧计划；
- E2E 直接断言「scan 前后 `导入/` 目录都不存在」。

重新 scan 的额外收益是安全：计划里的 `targetPath` 由源内容算出。如果让 renderer 把计划传回来再按它写盘，等于允许 renderer 指定任意写入路径——虽然 CORE-01 的路径守卫还在，但不该让攻击面从「源目录内容」扩大到「renderer 输入」。

代价是多读一遍源目录（几十毫秒），换「写入路径完全由主进程决定」，值得。

### 2. `run` 是 `AsyncIterable`，不是 Promise

进度是天然的流。用生成器就不需要设计「`onProgress` 回调 + 完成回调 + 错误回调」三件套，调用方 `for await` 即可：

```ts
for await (const event of importer.run(plan, ctx)) {
  if (event.type === 'item') updateProgress(event.index);
  if (event.type === 'done') report = event.report;
}
```

本卡的主进程侧只取最终报告（一次性返回给 renderer），但接口保持流式——IMP-05 的批量剪藏需要实时进度，届时不用改协议。

### 3. 源与目标是两个文件系统抽象

`SourceFs` / `TargetFs` 分开，而不是一个 `ImportFs`：

- 源可能在任意路径，甚至 zip 解压的临时目录（IMP-04 的 Notion / ENEX）；
- 目标永远是笔记库，**必须走 `Vault`**（路径守卫、原子写都在那里）。

混成一个接口，`checkRelativePath` 就无法区分「源路径校验」和「目标路径校验」，而这恰好是两套不同规则（源允许读任意文件，目标只允许写库内）。

### 4. 安全检查全是纯函数

`checkRelativePath` / `checkBatchLimits` / `sanitizeFileName` / `resolveConflict` 都不碰文件系统。

好处是这些规则能被直接单测（46 个用例），而不是埋在 IO 代码里靠 review 保证。安全代码最怕的就是「看起来对」——能断言就断言。

三个维度都要查：文件数（防大量小文件）、总大小（防少数大文件）、目录深度（防超深嵌套）。单看任一维度都能绕过。

### 5. 冲突策略在「计划阶段」一次算定

`applyConflictPolicy` 在 `run` 之前跑一遍，之后不再动态调整。

理由：用户在预览里看到的路径应该就是他最后拿到的路径。如果写到一半发现同名又改名，报告里的路径和预览对不上，用户会怀疑到底写哪去了。

同批次内的重名也算冲突（两个源文件同名不能都写同一目标）——这一点在「把不同目录压平到一个目标目录」时必然遇到。

### 6. 取消不回滚

手册 06 明确：「取消后已写入的文件保留，并在报告里列出」。

实现上只设 `cancelled: true` 并停止循环，不删已写的文件。回滚需要删除操作，而「删除用户刚导入的东西」风险高于「留下半个导入」——用户看到「已取消」会以为白做了，所以 UI 上必须写清「已写入的文件保留在笔记库中」。

### 7. `exists` 遇到 ENOENT 返回 false

E2E 抓到的真 bug：`createTargetFs.exists` 调 `vault.list(dir)`，而目标目录在首次导入时还不存在，`list` 抛 ENOENT，整个 `scan` 失败。

「目标不存在」正是最常见的情形（第一次导入）。改成 `.catch(() => [])`。

### 8. `handleIpc` 不再把普通 Error 收敛成固定文案

原来所有非 `ZzError` 的异常都被包成 `IPC handler failed`。排查上面那个 ENOENT 时，界面上只看到这一句，只能靠复现。

改为保留原始 `message`（不含堆栈），错误码仍是 `ZZ_INTERNAL_ERROR`。message 里通常是「哪个文件读不到」，不含除路径之外的隐私。

## 验证

- 单测：`packages/importers/tests/` **46 个**
  - `framework.test.ts`（37）：路径校验含控制字符/盘符/深度、批量限制四类、文件名净化、路径拆分、冲突解析三种策略、frontmatter 注入（含 CRLF 与已有字段）、目录源（跳过 `.git`/`node_modules`、拒绝越界）、`scan` 识别与不写盘
  - `execute.test.ts`（8）：写笔记与附件、skip/rename/overwrite 三策略、同批次重名、单项失败隔离、取消
- E2E：`apps/desktop/tests/e2e/viewers.mjs` 第 13 组
  - `import.list` 返回 markdown 导入器
  - `scan` 识别 2 篇笔记 + 1 个附件，`skip.xyz` 给警告，**且前后 `导入/` 目录都不存在**
  - `run` 落盘 3 个文件、保留子目录结构、不支持的类型不落盘、md 内容逐字节一致（不注入 frontmatter）
  - 第二次 `run` 按 rename 写出 `a (1).md`
- 全仓：`pnpm test` **47 文件 530 测试**；`pnpm check` 六步全绿。

## 顺带解决的行数问题

- `ipc.ts` 到 410 行 → 把 import 相关 schema 抽到 `packages/shared/src/import-schemas.ts`
- `framework.test.ts` 到 518 行 → 拆成 `framework.test.ts`（安全与扫描）+ `execute.test.ts`（流程语义），共享夹具放 `helpers.ts`

## 遗留

- **只有 `markdown` 一个导入器**：HTML/docx/pdf 在 IMP-02，tnote 在 IMP-03，Notion/ENEX 在 IMP-04，网页剪藏在 IMP-05。
- **压缩包输入未支持**：`SourceFs` 目前只有目录实现；zip 需要 `yauzl` 之类的流式解压，且解压到临时目录后要在 `finally` 里清理（防 zip 炸弹的检查已在 `checkBatchLimits` 就位）。
- **进度未实时推给界面**：`run` 是流式的，但 IPC 一次性返回。要做实时进度条得加事件通道（`webContents.send`），属于 UI 增强而非框架缺口。
- **导入后索引靠 watcher 追**：没有主动调索引。批量导入几千文件时逐文件通知会让 worker 队列堆积，watcher 的防抖反而更快。若实测「导完搜不到」，再考虑批量入队。
- **不保留原始 mtime**：手册要求「用 utimes 设置文件时间」，`TargetFs` 还没有这个方法，等 IMP-02 补。
- **`sanitizeFileName` 目前没被调用**：markdown 导入器原样复制文件名（用户的文件名本来就是合法的）。它是给「从网页标题生成文件名」这类场景准备的（IMP-02/05）。
