/**
 * 导入框架的类型定义（IMP-01）。
 *
 * 设计要点（手册 06）：
 * - **`scan` 只做分析，不写任何文件**。这条约束让「预览计划」成为真正安全的操作，
 *   用户可以反复扫描、比较不同目标目录，而笔记库不会有任何变化。
 * - **`run` 是 `AsyncIterable`**，逐条产出事件。好处是进度天然是流式的，
 *   调用方不需要为「怎么知道进行到哪了」再设计一套回调协议。
 * - 源与目标是**两个不同的文件系统抽象**：源可能在任意路径（甚至 zip 解压的临时目录），
 *   目标永远是笔记库。混成一个接口会让「路径守卫」失去意义。
 */

/** 源文件系统：读对方目录用。 */
export interface SourceFs {
  /** 源根目录的绝对路径。仅用于报告与展示，**不要**把它拼进目标路径。 */
  root: string;
  /** 递归列出目录（默认根目录）。 */
  list(dir?: string): Promise<SourceEntry[]>;
  /** 读文本。 */
  readText(relPath: string): Promise<string>;
  /** 读二进制。 */
  readBinary(relPath: string): Promise<Uint8Array>;
}

/** 源目录里的一项。 */
export interface SourceEntry {
  /** 相对源根目录的路径，`/` 分隔。 */
  path: string;
  kind: 'file' | 'directory';
  /** 字节数，目录为 0。 */
  size: number;
}

/** 目标文件系统：写笔记库用。 */
export interface TargetFs {
  /** 写文本（父目录不存在时自动创建）。 */
  writeText(relPath: string, content: string): Promise<void>;
  /** 写二进制。 */
  writeBinary(relPath: string, data: Uint8Array): Promise<void>;
  /** 目标路径是否已存在。 */
  exists(relPath: string): Promise<boolean>;
}

/** 导入上下文。 */
export interface ImportContext {
  /** 源。 */
  source: SourceFs;
  /** 目标。 */
  target: TargetFs;
  /** 目标目录（笔记库内相对路径），计划里的 targetPath 都相对于它。 */
  targetDir: string;
  /** 计划冲突的处理方式。 */
  onConflict: ConflictPolicy;
  /** 取消信号。`run` 里每个循环都要检查。 */
  signal?: AbortSignal;
  /**
   * scan → run 的传递数据（Notion 导入器用：链接重命名表）。
   *
   * 框架本身不读它；放这里是因为 `run` 只拿到 plan 与 ctx，
   * 而「哪些文件改了名」只在 scan 时知道。其它导入器不要用——
   * 需要 scan/run 之间共享状态时优先考虑把信息放进 plan.items。
   */
  renames?: Map<string, string>;
}

/** 冲突处理策略（手册 06：跳过 / 重命名 / 覆盖）。 */
export type ConflictPolicy = 'skip' | 'rename' | 'overwrite';

/** 一个待导入项。 */
export interface PlanItem {
  /** 源相对路径。 */
  source: string;
  /** 目标相对路径（相对笔记库根，不是相对 targetDir——避免调用方二次拼接出错）。 */
  targetPath: string;
  kind: 'note' | 'attachment';
  /**
   * 附件在源笔记里的序号（IMP-03 专用）。
   *
   * `.tnote` 里的一张图没有独立源文件，它的身份是「哪篇笔记的第几张图」
   * （`source` + `assetIndex`）。普通导入器的附件是真实文件，这里留空。
   */
  assetIndex?: number;
  /** 目标已存在时的冲突类型。`undefined` 表示无冲突。 */
  conflict?: 'exists';
  /** 该项占用的字节数，用于计划的体量统计。 */
  size: number;
}

/** 一次导入的计划。 */
export interface ImportPlan {
  /** 导入器 id。 */
  importerId: string;
  /** 目标目录（笔记库内相对路径）。 */
  targetDir: string;
  items: PlanItem[];
  /** 非致命问题：不支持的扩展名、空文件、编码可疑等。 */
  warnings: string[];
  stats: {
    notes: number;
    attachments: number;
    /** 总字节数。 */
    bytes: number;
    /** 冲突项数量。 */
    conflicts: number;
  };
}

/** `run` 产出的事件。 */
export type ImportEvent =
  | { type: 'start'; total: number }
  | { type: 'item'; index: number; source: string; targetPath: string; status: ItemStatus }
  | { type: 'warning'; message: string }
  | { type: 'done'; report: ImportReport };

/** 单项结果。 */
export type ItemStatus = 'ok' | 'skipped' | 'renamed' | 'overwritten' | 'failed';

/** 一份导入报告。 */
export interface ImportReport {
  importerId: string;
  targetDir: string;
  /** 起止时间（毫秒时间戳）。 */
  startedAt: number;
  finishedAt: number;
  /** 是否被用户取消。取消后已写入的文件保留。 */
  cancelled: boolean;
  /** 逐项结果。 */
  results: ImportResultItem[];
  warnings: string[];
  stats: {
    ok: number;
    skipped: number;
    failed: number;
    bytes: number;
  };
}

/** 单项结果明细。 */
export interface ImportResultItem {
  source: string;
  targetPath: string;
  status: ItemStatus;
  /** 失败原因；`status === 'failed'` 时必有。 */
  error?: string;
}

/** 导入器能力声明与实现。 */
export interface Importer {
  /** 稳定 id，如 `markdown`、`obsidian`。 */
  id: string;
  /** 界面显示名。 */
  label: string;
  /** 一句话说明「这个导入器吃什么」。 */
  description: string;
  accepts: {
    dirs?: boolean;
    extensions?: string[];
    url?: boolean;
  };
  /** 是否 Pro 功能（手册 00 定价）。 */
  pro: boolean;
  /** 只分析，不写任何文件。 */
  scan(ctx: ImportContext): Promise<ImportPlan>;
  /** 逐条执行并产出事件。 */
  run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent>;
}

/** 导入输入：界面传来的选择。 */
export interface ImportInput {
  importerId: string;
  /** 源根目录绝对路径。 */
  sourceDir: string;
  /** 目标目录（笔记库内相对路径）。`''` 表示笔记库根。 */
  targetDir: string;
  onConflict: ConflictPolicy;
}
