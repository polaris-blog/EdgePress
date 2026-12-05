/**
 * Minimal ZIP reader for admin theme uploads.
 *
 * Only what archivers actually emit for plain files is supported: `stored`
 * (method 0) and `deflate` (method 8, inflated through `DecompressionStream`).
 * ZIP64, encrypted entries and multi-disk archives fail with a clear message
 * instead of silently producing garbage.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

/** EOCD record is 22 bytes plus at most 64KB of trailing comment. */
const EOCD_SCAN_LIMIT = 22 + 0xffff;

export interface ZipEntry {
  /** Entry path, with backslashes normalised to `/`. */
  name: string;
  data: Uint8Array;
}

export interface ZipLimits {
  maxArchiveBytes?: number;
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
}

const DEFAULT_LIMITS: Required<ZipLimits> = {
  maxArchiveBytes: 5 * 1024 * 1024,
  maxEntries: 400,
  maxEntryBytes: 2 * 1024 * 1024,
  maxTotalBytes: 4 * 1024 * 1024,
};

export async function readZipArchive(
  input: ArrayBuffer | Uint8Array,
  limits: ZipLimits = {},
): Promise<ZipEntry[]> {
  const options = { ...DEFAULT_LIMITS, ...limits };
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!bytes.byteLength) throw new Error("上传的文件为空。");
  if (bytes.byteLength > options.maxArchiveBytes) {
    throw new Error(`主题包压缩后不能超过 ${Math.floor(options.maxArchiveBytes / 1024 / 1024)}MB。`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  if (eocd < 0) throw new Error("文件不是有效的 ZIP 压缩包。");

  const diskNumber = view.getUint16(eocd + 4, true);
  const directoryDisk = view.getUint16(eocd + 6, true);
  const entryCount = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (diskNumber !== 0 || directoryDisk !== 0) throw new Error("不支持分卷 ZIP 压缩包。");
  if (entryCount === 0xffff || directoryOffset === 0xffffffff || directorySize === 0xffffffff) {
    throw new Error("暂不支持 ZIP64 格式的主题包。");
  }
  if (entryCount > options.maxEntries) {
    throw new Error(`主题包文件数量不能超过 ${options.maxEntries} 个。`);
  }
  if (directoryOffset + directorySize > bytes.byteLength) throw new Error("ZIP 中央目录损坏。");

  const entries: ZipEntry[] = [];
  let totalBytes = 0;
  let cursor = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
      throw new Error("ZIP 中央目录损坏。");
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    if (nameStart + nameLength > bytes.byteLength) throw new Error("ZIP 条目名称损坏。");
    const name = new TextDecoder("utf-8").decode(bytes.subarray(nameStart, nameStart + nameLength)).replace(/\\/g, "/");
    cursor = nameStart + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) continue; // Directory marker, no payload.
    if (flags & 0x0001) throw new Error(`主题包中的 ${name} 已加密，无法读取。`);
    if (uncompressedSize > options.maxEntryBytes) throw new Error(`文件 ${name} 解压后体积过大。`);
    if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
      throw new Error(`ZIP 条目 ${name} 的本地头损坏。`);
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > bytes.byteLength) throw new Error(`ZIP 条目 ${name} 的数据损坏。`);
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);

    let data: Uint8Array;
    if (method === 0) {
      data = raw.slice();
    } else if (method === 8) {
      data = await inflateRaw(raw);
    } else {
      throw new Error(`文件 ${name} 使用了不支持的压缩方式，请用普通 ZIP（deflate/stored）重新打包。`);
    }
    // Trust the actual output, not just the header, so a forged size cannot
    // smuggle an oversized payload past the entry budget.
    if (data.byteLength > options.maxEntryBytes) throw new Error(`文件 ${name} 解压后体积过大。`);
    totalBytes += data.byteLength;
    if (totalBytes > options.maxTotalBytes) throw new Error("主题包解压后体积过大。");
    entries.push({ name, data });
  }
  return entries;
}

function findEndOfCentralDirectory(view: DataView): number {
  const minimum = Math.max(0, view.byteLength - EOCD_SCAN_LIMIT);
  for (let offset = view.byteLength - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

async function inflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  // Copy into a fresh ArrayBuffer: the buffer of the upload is ArrayBufferLike,
  // which is not accepted as a BlobPart by the Workers type definitions.
  const payload = new Uint8Array(raw.byteLength);
  payload.set(raw);
  const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
