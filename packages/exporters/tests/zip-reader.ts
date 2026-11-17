/**
 * 测试用的最小 zip 读取器（store 模式）。
 *
 * 为什么不用 `yauzl`/`fflate`：`packages/core` 已经有生产级的 `unzip.ts`，
 * 但 `exporters` 不允许依赖 `preview`（依赖方向），而这里要验的恰好是
 * 「我们自己写出来的包能不能被解回来」——用第三方读也不失为一种交叉验证，
 * 但那会给测试引一个新依赖。80 行的中央目录遍历足够。
 */

/** 解出来的一项。 */
export interface ReadEntry {
  path: string;
  data: Uint8Array;
}

/** 从 zip 字节里读出所有条目。 */
export function readZipEntries(zip: Uint8Array): ReadEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const total = view.byteLength;

  // 从尾部向前找 EOCD 签名（0x06054b50）。注释最长 65535，扫 22 + 65535 字节足够。
  let eocd = -1;
  for (let offset = total - 22; offset >= Math.max(0, total - 22 - 0xffff); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是合法的 zip：找不到 EOCD');

  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);

  const entries: ReadEntry[] = [];
  let cursor = centralOffset;

  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('不是合法的 zip：中央目录损坏');
    }

    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const name = new TextDecoder().decode(zip.subarray(cursor + 46, cursor + 46 + nameLength));

    // 本地头：签名(4) + 版本(2) + 标志(2) + 方法(2) + 时间(2) + 日期(2) + crc(4)
    //        + 压缩大小(4) + 原始大小(4) + 名称长度(2) + 额外长度(2)
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = zip.subarray(dataStart, dataStart + compressedSize);

    if (method !== 0) {
      throw new Error(`暂不支持压缩方法 ${method}（本项目只用 store 模式）`);
    }

    entries.push({ path: name, data: raw });
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}
