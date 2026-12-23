// ==========================================================================
// FilesHelper — Zero-Dependency Pure JS ZIP Reader & Writer
// Uses native CompressionStream/DecompressionStream ('deflate-raw') when
// supported (iOS 16.4+, Chrome, Firefox, Node 22) with clean STORE fallback.
// ==========================================================================

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

// Precompute standard IEEE 802.3 CRC-32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

async function streamTransform(uint8, StreamCtor) {
  const stream = new StreamCtor('deflate-raw');
  const writer = stream.writable.getWriter();
  writer.write(uint8);
  writer.close();
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function tryDeflateRaw(uint8) {
  if (typeof CompressionStream === 'undefined' || uint8.byteLength < 64) {
    return null;
  }
  try {
    const compressed = await streamTransform(uint8, CompressionStream);
    return compressed.byteLength < uint8.byteLength ? compressed : null;
  } catch {
    return null;
  }
}

async function inflateRaw(uint8) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not supported on this browser version.');
  }
  return streamTransform(uint8, DecompressionStream);
}

/**
 * Create a standard ZIP Blob/Uint8Array from entries:
 * entries = [{ path: 'folder/file.txt', data: Uint8Array | Blob, modified?: Date }]
 */
export async function createZipUint8(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = String(entry.path || 'file').replace(/^\/+/, '');
    const nameBytes = encoder.encode(cleanPath);
    let rawBytes;
    if (entry.data instanceof Uint8Array) {
      rawBytes = entry.data;
    } else if (entry.data && typeof entry.data.arrayBuffer === 'function') {
      rawBytes = new Uint8Array(await entry.data.arrayBuffer());
    } else if (typeof entry.data === 'string') {
      rawBytes = encoder.encode(entry.data);
    } else {
      rawBytes = new Uint8Array(0);
    }

    const checksum = crc32(rawBytes);
    const deflated = await tryDeflateRaw(rawBytes);
    const method = deflated ? 8 : 0;
    const payload = deflated || rawBytes;
    const { dosDate, dosTime } = toDosDateTime(entry.modified ? new Date(entry.modified) : new Date());

    // Local File Header (30 bytes + filename)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034B50, true);      // Signature
    lv.setUint16(4, 20, true);              // Version needed (2.0)
    lv.setUint16(6, 0x0800, true);          // UTF-8 filename flag
    lv.setUint16(8, method, true);          // Compression method
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, payload.byteLength, true);
    lv.setUint32(22, rawBytes.byteLength, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);              // Extra len
    lfh.set(nameBytes, 30);

    // Central Directory Header (46 bytes + filename)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014B50, true);      // Signature
    cv.setUint16(4, 20, true);              // Version made by
    cv.setUint16(6, 20, true);              // Version needed
    cv.setUint16(8, 0x0800, true);          // UTF-8 flag
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, payload.byteLength, true);
    cv.setUint32(24, rawBytes.byteLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);              // Extra len
    cv.setUint16(32, 0, true);              // Comment len
    cv.setUint16(34, 0, true);              // Disk start
    cv.setUint16(36, 0, true);              // Internal attrs
    cv.setUint32(38, cleanPath.endsWith('/') ? 0x10 : 0, true); // External attrs
    cv.setUint32(42, offset, true);         // Local header offset
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    offset += lfh.byteLength + payload.byteLength;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.byteLength;

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054B50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + cdSize + 22;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) { out.set(part, pos); pos += part.byteLength; }
  for (const part of centralParts) { out.set(part, pos); pos += part.byteLength; }
  out.set(eocd, pos);
  return out;
}

export async function createZipBlob(entries) {
  const bytes = await createZipUint8(entries);
  return new Blob([bytes], { type: 'application/zip' });
}

/**
 * Parse a ZIP archive and list its entries without extracting everything.
 */
export async function parseZip(blobOrBytes) {
  const bytes = blobOrBytes instanceof Uint8Array
    ? blobOrBytes
    : new Uint8Array(await blobOrBytes.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate EOCD signature (0x06054b50) scanning backwards
  const minPos = Math.max(0, bytes.byteLength - 65557);
  let eocdPos = -1;
  for (let i = bytes.byteLength - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054B50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('Invalid ZIP file (End of Central Directory not found).');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  const entries = [];
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.byteLength || view.getUint32(ptr, true) !== 0x02014B50) {
      break;
    }
    const method = view.getUint16(ptr + 10, true);
    const crc = view.getUint32(ptr + 16, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);

    const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
    const path = decoder.decode(nameBytes);
    const isDir = path.endsWith('/');

    entries.push({
      path,
      isDir,
      method,
      crc,
      compressedSize: compSize,
      uncompressedSize: uncompSize,
      localOffset,
    });

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return { bytes, entries };
}

/**
 * Extract a single entry from a parsed ZIP object -> Uint8Array
 */
export async function extractZipEntry(parsedZip, entry) {
  const { bytes } = parsedZip;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pos = entry.localOffset;

  if (view.getUint32(pos, true) !== 0x04034B50) {
    throw new Error(`Corrupt local header for ${entry.path}`);
  }

  const nameLen = view.getUint16(pos + 26, true);
  const extraLen = view.getUint16(pos + 28, true);
  const dataStart = pos + 30 + nameLen + extraLen;
  const compSlice = bytes.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) {
    return new Uint8Array(compSlice);
  }
  if (entry.method === 8) {
    return inflateRaw(compSlice);
  }
  throw new Error(`Unsupported ZIP compression method (${entry.method}) for ${entry.path}`);
}
