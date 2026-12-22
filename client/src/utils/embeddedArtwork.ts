export type SafeArtworkMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ExtractedArtwork {
  blob: Blob;
  mimeType: SafeArtworkMime;
}

const MIN_ARTWORK_BYTES = 100;
const MAX_ARTWORK_BYTES = 4 * 1024 * 1024; // 4 MiB

/**
 * Strictly validates image magic bytes (JPEG, PNG, WebP) and size bounds.
 * Never allows SVG, HTML, or arbitrary payloads.
 */
export function detectSafeArtworkMime(bytes: Uint8Array): SafeArtworkMime | null {
  if (bytes.byteLength < MIN_ARTWORK_BYTES || bytes.byteLength > MAX_ARTWORK_BYTES) {
    return null;
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateArtworkBytes(bytes: Uint8Array): ExtractedArtwork | null {
  const mimeType = detectSafeArtworkMime(bytes);
  if (!mimeType) return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    blob: new Blob([copy], { type: mimeType }),
    mimeType,
  };
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.byteLength) return 0;
  return (
    ((bytes[offset] << 24) >>> 0) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  ) >>> 0;
}

function readUint24BE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 3 > bytes.byteLength) return 0;
  return (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
}

function readSyncsafe32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.byteLength) return 0;
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.byteLength) return '';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function skipNullTerminatedString(
  bytes: Uint8Array,
  start: number,
  end: number,
  isTwoByteEncoding: boolean
): number {
  if (isTwoByteEncoding) {
    let pos = start;
    while (pos + 1 < end) {
      if (bytes[pos] === 0 && bytes[pos + 1] === 0) {
        return pos + 2;
      }
      pos += 2;
    }
    return -1;
  }

  for (let pos = start; pos < end; pos += 1) {
    if (bytes[pos] === 0) {
      return pos + 1;
    }
  }
  return -1;
}

function unsynchronise(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && i + 1 < bytes.byteLength && bytes[i + 1] === 0x00) {
      i += 1;
    }
  }
  return new Uint8Array(out);
}

/**
 * 1. MP3 ID3v2.2 (PIC) & ID3v2.3 / ID3v2.4 (APIC)
 */
function extractFromId3v2(bytes: Uint8Array): ExtractedArtwork | null {
  if (bytes.byteLength < 10) return null;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null; // "ID3"

  const majorVersion = bytes[3];
  if (majorVersion < 2 || majorVersion > 4) return null;

  const tagFlags = bytes[5];
  const tagSize = readSyncsafe32(bytes, 6);
  const tagEnd = Math.min(10 + tagSize, bytes.byteLength);
  let pos = 10;

  // Skip optional extended header
  if ((tagFlags & 0x40) !== 0 && pos + 4 <= tagEnd) {
    if (majorVersion === 4) {
      const extSize = readSyncsafe32(bytes, pos);
      pos += Math.max(6, extSize);
    } else if (majorVersion === 3) {
      const extSize = readUint32BE(bytes, pos);
      pos += 4 + extSize;
    }
  }

  let fallbackCandidate: ExtractedArtwork | null = null;
  let framesScanned = 0;

  while (pos < tagEnd && framesScanned < 512) {
    framesScanned += 1;
    if (bytes[pos] === 0x00) break; // Tag padding

    let frameId = '';
    let frameSize = 0;
    let frameFlags = 0;
    let headerSize = 0;

    if (majorVersion === 2) {
      if (pos + 6 > tagEnd) break;
      frameId = readAscii(bytes, pos, 3);
      frameSize = readUint24BE(bytes, pos + 3);
      headerSize = 6;
    } else {
      if (pos + 10 > tagEnd) break;
      frameId = readAscii(bytes, pos, 4);
      const syncSize = readSyncsafe32(bytes, pos + 4);
      const rawSize = readUint32BE(bytes, pos + 4);
      frameSize = majorVersion === 4 ? syncSize : rawSize;
      // Fallback for buggy v2.4 encoders that wrote raw uint32 instead of syncsafe
      if (
        majorVersion === 4 &&
        rawSize !== syncSize &&
        pos + 10 + syncSize > tagEnd &&
        pos + 10 + rawSize <= tagEnd
      ) {
        frameSize = rawSize;
      }
      frameFlags = (bytes[pos + 8] << 8) | bytes[pos + 9];
      headerSize = 10;
    }

    if (frameSize <= 0) break;
    const frameStart = pos + headerSize;
    const frameEnd = frameStart + frameSize;
    if (frameEnd > bytes.byteLength) break;

    if (frameId === 'APIC' || frameId === 'PIC') {
      let payload = bytes.subarray(frameStart, frameEnd);

      // Handle ID3v2.4 frame-level data length indicator & unsynchronisation
      if (majorVersion === 4) {
        let pOffset = 0;
        if ((frameFlags & 0x0001) !== 0 && payload.byteLength >= 4) {
          pOffset = 4;
        }
        payload = payload.subarray(pOffset);
        if ((frameFlags & 0x0002) !== 0) {
          payload = unsynchronise(payload);
        }
      } else if ((tagFlags & 0x80) !== 0) {
        payload = unsynchronise(payload);
      }

      if (payload.byteLength > 10) {
        const textEncoding = payload[0];
        const isTwoByte = textEncoding === 1 || textEncoding === 2;
        let cursor = 1;

        if (frameId === 'PIC') {
          // 3-byte image format ("JPG", "PNG")
          cursor += 3;
        } else {
          // Null-terminated MIME string (always 1-byte Latin-1)
          const next = skipNullTerminatedString(payload, cursor, payload.byteLength, false);
          if (next < 0) {
            pos = frameEnd;
            continue;
          }
          cursor = next;
        }

        if (cursor < payload.byteLength) {
          const picType = payload[cursor];
          cursor += 1;

          const imgStart = skipNullTerminatedString(payload, cursor, payload.byteLength, isTwoByte);
          if (imgStart > 0 && imgStart < payload.byteLength) {
            const imgSlice = payload.subarray(imgStart);
            const validated = validateArtworkBytes(imgSlice);
            if (validated) {
              // Picture type 0x03 = Front Cover (highest priority)
              if (picType === 0x03) {
                return validated;
              }
              if (!fallbackCandidate) {
                fallbackCandidate = validated;
              }
            }
          }
        }
      }
    }

    pos = frameEnd;
  }

  return fallbackCandidate;
}

/**
 * 2. MP4 / M4A (moov -> udta -> meta -> ilst -> covr -> data)
 */
const MP4_CONTAINER_BOXES: ReadonlySet<string> = new Set([
  'moov',
  'udta',
  'meta',
  'ilst',
  'covr',
]);

function searchMp4Boxes(
  bytes: Uint8Array,
  start: number,
  end: number,
  inCovr: boolean,
  depth: number
): ExtractedArtwork | null {
  if (depth > 10 || start >= end) return null;

  let pos = start;
  let boxesVisited = 0;

  while (pos + 8 <= end && boxesVisited < 256) {
    boxesVisited += 1;
    let boxSize = readUint32BE(bytes, pos);
    const boxType = readAscii(bytes, pos + 4, 4);
    let headerSize = 8;

    if (boxSize === 1) {
      // 64-bit largesize box
      if (pos + 16 > end) break;
      const high = readUint32BE(bytes, pos + 8);
      const low = readUint32BE(bytes, pos + 12);
      if (high > 0) break; // Exceeds buffer slice
      boxSize = low;
      headerSize = 16;
    } else if (boxSize === 0) {
      boxSize = end - pos;
    }

    if (boxSize < headerSize) break;
    const boxEnd = Math.min(pos + boxSize, end);
    const payloadStart = pos + headerSize;

    if (inCovr && boxType === 'data') {
      // data box payload: 4 bytes type indicator + 4 bytes locale + raw image data
      const imgStart = payloadStart + 8;
      if (imgStart < boxEnd && pos + boxSize <= bytes.byteLength) {
        const validated = validateArtworkBytes(bytes.subarray(imgStart, boxEnd));
        if (validated) return validated;
      }
    } else if (MP4_CONTAINER_BOXES.has(boxType)) {
      const nextInCovr = inCovr || boxType === 'covr';
      if (boxType === 'meta') {
        // ISO BMFF meta is normally a FullBox (4-byte version+flags before child boxes)
        const fromFullBox = searchMp4Boxes(bytes, payloadStart + 4, boxEnd, nextInCovr, depth + 1);
        if (fromFullBox) return fromFullBox;
        // Fallback for non-standard meta boxes without version/flags
        const fromDirect = searchMp4Boxes(bytes, payloadStart, boxEnd, nextInCovr, depth + 1);
        if (fromDirect) return fromDirect;
      } else {
        const found = searchMp4Boxes(bytes, payloadStart, boxEnd, nextInCovr, depth + 1);
        if (found) return found;
      }
    }

    pos = boxEnd;
  }

  return null;
}

function extractFromMp4(bytes: Uint8Array): ExtractedArtwork | null {
  if (bytes.byteLength < 12) return null;
  const ftyp = readAscii(bytes, 4, 4);
  if (ftyp !== 'ftyp' && ftyp !== 'moov') return null;
  return searchMp4Boxes(bytes, 0, bytes.byteLength, false, 0);
}

/**
 * 3. FLAC (fLaC metadata block type 6: PICTURE)
 */
function extractFromFlac(bytes: Uint8Array): ExtractedArtwork | null {
  if (bytes.byteLength < 8) return null;
  if (bytes[0] !== 0x66 || bytes[1] !== 0x4c || bytes[2] !== 0x61 || bytes[3] !== 0x43) {
    return null; // "fLaC"
  }

  let pos = 4;
  let fallbackCandidate: ExtractedArtwork | null = null;
  let blocksVisited = 0;

  while (pos + 4 <= bytes.byteLength && blocksVisited < 128) {
    blocksVisited += 1;
    const header = bytes[pos];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = readUint24BE(bytes, pos + 1);
    const blockStart = pos + 4;
    const blockEnd = blockStart + blockLen;
    if (blockEnd > bytes.byteLength) break;

    if (blockType === 6 && blockLen > 32) {
      let cursor = blockStart;
      const picType = readUint32BE(bytes, cursor);
      cursor += 4;

      const mimeLen = readUint32BE(bytes, cursor);
      cursor += 4 + mimeLen;

      if (cursor + 4 <= blockEnd) {
        const descLen = readUint32BE(bytes, cursor);
        cursor += 4 + descLen;

        // Skip width (4), height (4), color depth (4), indexed colors (4)
        cursor += 16;

        if (cursor + 4 <= blockEnd) {
          const dataLen = readUint32BE(bytes, cursor);
          cursor += 4;
          if (dataLen > 0 && cursor + dataLen <= blockEnd) {
            const validated = validateArtworkBytes(bytes.subarray(cursor, cursor + dataLen));
            if (validated) {
              if (picType === 3) {
                return validated;
              }
              if (!fallbackCandidate) {
                fallbackCandidate = validated;
              }
            }
          }
        }
      }
    }

    pos = blockEnd;
    if (isLast) break;
  }

  return fallbackCandidate;
}

/**
 * Extracts an embedded album cover (JPEG, PNG, WebP) from an audio file buffer
 * with zero external requests. Supports MP3 (ID3v2.2/2.3/2.4), MP4/M4A, and FLAC.
 */
export function extractEmbeddedArtwork(buffer: ArrayBuffer): ExtractedArtwork | null {
  try {
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength < 16) return null;

    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      return extractFromId3v2(bytes);
    }
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
      return extractFromFlac(bytes);
    }
    if (readAscii(bytes, 4, 4) === 'ftyp' || readAscii(bytes, 4, 4) === 'moov') {
      return extractFromMp4(bytes);
    }
    return null;
  } catch {
    return null;
  }
}
