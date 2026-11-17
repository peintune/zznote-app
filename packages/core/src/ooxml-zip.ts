/**
 * ZIP 解包（PV-03）。
 *
 * 为什么自己写：`packages/preview` 只能依赖 `shared`，而 docx/xlsx/pptx 本质是 zip + XML。
 * 引入 `yauzl`/`fflate` 需要额外论证；而解析 zip 的**读取**端只需要：
 * 找中央目录 → 逐个读本地头 → 按压缩方法 inflate。约 150 行。
 *
 * 与 EXP-01 的 `buildZip`（写）互补：那边只写 store 模式，这边要能读 deflate，
 * 因为 Office 文件几乎都是 deflate 压缩的。
 */

import { inflateRawSync } from 'node:zlib';

/** 解包出的一项。 */
export interface ZipFile {
  /** 包内路径。 */
  path: string;
  data: Uint8Array;
}

/** 解包结果。 */
export interface UnzipResult {
  files: ZipFile[];
  /** 非致命问题（跳过加密条目等）。 */
  warnings: string[];
}

/**
 * 解包 zip。
 *
 * 只支持 store（0）与 deflate（8）两种压缩方法——zip 规范里其余方法
 * （bzip2、lzma、zstd）在 Office 文件里几乎不出现，遇到就跳过并警告。
 */
export function unzip(buffer: Uint8Array): UnzipResult {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const warnings: string[] = [];
  const files: ZipFile[] = [];

  const endOffset = findEndOfCentralDirectory(view, buffer.length);
  if (endOffset < 0) {
    throw new Error('不是合法的 zip 文件（找不到中央目录）');
  }

  const count = view.getUint16(endOffset + 10, true);
  let cursor = view.getUint32(endOffset + 16, true);

  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) {
      warnings.push(`中央目录第 ${index} 项签名异常，停止解析`);
      break;
    }

    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const nameBytes = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
    const path = new TextDecoder().decode(nameBytes);
    cursor += 46 + nameLength + extraLength + commentLength;

    // 目录条目不产出数据。
    if (path.endsWith('/')) continue;

    // 位 0 = 加密。
    if ((flags & 0x1) !== 0) {
      warnings.push(`${path}：加密条目，已跳过`);
      continue;
    }

    // 本地头的文件名与扩展字段长度可能和中央目录不同，必须按本地头算数据起点。
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      warnings.push(`${path}：本地头签名异常，已跳过`);
      continue;
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) {
      files.push({ path, data: raw });
      continue;
    }
    if (method === 8) {
      try {
        files.push({ path, data: new Uint8Array(inflateRawSync(raw)) });
      } catch (caught) {
        warnings.push(`${path}：解压失败（${caught instanceof Error ? caught.message : caught}）`);
      }
      continue;
    }

    warnings.push(`${path}：不支持的压缩方法 ${method}，已跳过`);
  }

  return { files, warnings };
}

/** 从尾部倒着找中央目录结束记录（可能带注释，所以不能只查最后 22 字节）。 */
function findEndOfCentralDirectory(view: DataView, length: number): number {
  const maxComment = Math.min(0xffff, length);
  for (let offset = length - 22; offset >= length - 22 - maxComment && offset >= 0; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  return -1;
}

/** 按路径取文件（大小写不敏感：OOXML 内部路径大小写不稳定）。 */
export function findFile(files: readonly ZipFile[], target: string): ZipFile | undefined {
  const lowered = target.toLowerCase();
  return files.find((file) => file.path.toLowerCase() === lowered);
}

/** 按前缀取文件（如 `word/` 下的全部媒体）。 */
export function filesUnder(files: readonly ZipFile[], prefix: string): ZipFile[] {
  const lowered = prefix.toLowerCase();
  return files.filter((file) => file.path.toLowerCase().startsWith(lowered));
}
