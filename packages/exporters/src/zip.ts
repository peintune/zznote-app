/**
 * 极简 zip 打包（EXP-01）。
 *
 * 为什么手写而不引 `yazl`/`fflate`：
 * - 本仓的 `workspace.test.ts` 要求每个外部依赖都在 ADR 里论证过；
 * - 我们需要的能力只有「把若干个已知长度的文件按 store（不压缩）方式打包」，
 *   zip 的 store 模式格式非常简单（无压缩、只需两个头 + 中央目录），
 *   约 120 行可读代码，比引一个库再解释为什么引更省事。
 *
 * 代价：**不压缩**。导出的 Markdown + 图片本来多是已压缩格式（png/jpg）或小文本，
 * deflate 收益有限；真要压缩时换成 `fflate` 只需替换 `buildZip` 一个函数。
 *
 * 格式参考：PKWARE APPNOTE 4.3.7 章。CRC32 表内联，避免依赖 `zlib.crc32`（Node 20+ 才有）。
 */

/** 待打包的一项。 */
export interface ZipEntry {
  /** 包内路径，`/` 分隔，不要以 `/` 开头。 */
  path: string;
  data: Uint8Array;
  /** 修改时间。不传则用当前时间。 */
  mtime?: Date;
}

/** CRC32 查表（多项式 0xEDB88320，与 zip 规范一致）。 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/** 计算 CRC32。 */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    crc = CRC_TABLE[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 把 Date 转成 DOS 时间/日期（zip 的本地时间，非 UTC）。 */
export function toDosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time:
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      ((date.getSeconds() >> 1) & 0x1f),
    date:
      (((year - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0x0f) << 5) |
      (date.getDate() & 0x1f),
  };
}

/** 本地文件头签名与中央目录签名。 */
const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;

/** 打包成 zip 字节流。 */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();

  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(normalizePath(entry.path));
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const stamp = toDosDateTime(entry.mtime ?? new Date());

    // 本地文件头（30 字节 + 文件名）。
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL_SIG, true);
    lv.setUint16(4, 20, true); // 解压所需版本 2.0
    lv.setUint16(6, 0x0800, true); // 通用标志：文件名是 UTF-8
    lv.setUint16(8, 0, true); // 压缩方法 0 = store
    lv.setUint16(10, stamp.time, true);
    lv.setUint16(12, stamp.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); // 压缩后大小
    lv.setUint32(22, size, true); // 原始大小
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // 扩展字段长度
    local.set(nameBytes, 30);

    locals.push(local, entry.data);

    // 中央目录项（46 字节 + 文件名）。
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, CENTRAL_SIG, true);
    cv.setUint16(4, 20, true); // 创建者版本
    cv.setUint16(6, 20, true); // 解压所需版本
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, stamp.time, true);
    cv.setUint16(14, stamp.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // 扩展字段
    cv.setUint16(32, 0, true); // 注释
    cv.setUint16(34, 0, true); // 起始磁盘
    cv.setUint16(36, 0, true); // 内部属性
    cv.setUint32(38, 0, true); // 外部属性
    cv.setUint32(42, offset, true); // 本地头偏移
    central.set(nameBytes, 46);

    centrals.push(central);
    offset += local.length + entry.data.length;
  }

  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
  const centralOffset = offset;

  // 中央目录结束记录（22 字节）。
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, END_SIG, true);
  ev.setUint16(4, 0, true); // 当前磁盘
  ev.setUint16(6, 0, true); // 中央目录起始磁盘
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  ev.setUint16(20, 0, true); // 注释长度

  return concat([...locals, ...centrals, end]);
}

/** 路径规范化：去掉前导 `/`、反斜杠转正斜杠。 */
export function normalizePath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}
