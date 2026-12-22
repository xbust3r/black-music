<?php
declare(strict_types=1);

namespace BlackMusic\Services;

/**
 * Pure-PHP zero-dependency embedded cover art extractor for MP3 (ID3v2.2/2.3/2.4),
 * MP4/M4A (covr/data atom), and FLAC (METADATA_BLOCK_PICTURE).
 * Strictly validates real image magic bytes (JPEG, PNG, WebP) — never trusts embedded MIME strings.
 */
final class ArtworkExtractor
{
    public const MIN_IMAGE_BYTES = 100;
    public const MAX_IMAGE_BYTES = 4194304; // 4 MiB

    /**
     * Strictly verifies real image magic bytes and enforces size bounds (100 B .. 4 MiB).
     * Rejects SVG, HTML, and all non-raster formats.
     */
    public static function detectImageMime(string $data): ?string
    {
        $len = strlen($data);
        if ($len < self::MIN_IMAGE_BYTES || $len > self::MAX_IMAGE_BYTES) {
            return null;
        }

        // JPEG: FF D8 FF
        if (str_starts_with($data, "\xFF\xD8\xFF")) {
            return 'image/jpeg';
        }

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (str_starts_with($data, "\x89PNG\r\n\x1A\n")) {
            return 'image/png';
        }

        // WebP: RIFF....WEBP
        if ($len >= 12 && substr($data, 0, 4) === 'RIFF' && substr($data, 8, 4) === 'WEBP') {
            return 'image/webp';
        }

        return null;
    }

    /**
     * Extracts embedded cover artwork from the leading bytes of an audio file.
     *
     * @return array{bytes: string, mime: string}|null
     */
    public static function extractFromBytes(string $bytes, string $audioMime = ''): ?array
    {
        $len = strlen($bytes);
        if ($len < 16) {
            return null;
        }

        if (str_starts_with($bytes, 'ID3')) {
            return self::extractFromId3v2($bytes);
        }

        if (str_starts_with($bytes, 'fLaC')) {
            return self::extractFromFlac($bytes);
        }

        if (substr($bytes, 4, 4) === 'ftyp') {
            return self::extractFromMp4($bytes);
        }

        // Fallback based on declared MIME if container starts slightly differently
        $lowerMime = strtolower(trim($audioMime));
        if (str_contains($lowerMime, 'mp4') || str_contains($lowerMime, 'm4a')) {
            return self::extractFromMp4($bytes);
        }

        return null;
    }

    /**
     * Parses ID3v2.2 (PIC), ID3v2.3 (APIC), and ID3v2.4 (APIC) picture frames.
     * Prefers Front Cover (picture type 0x03) when multiple frames are present.
     *
     * @return array{bytes: string, mime: string}|null
     */
    private static function extractFromId3v2(string $bytes): ?array
    {
        $totalLen = strlen($bytes);
        if ($totalLen < 10 || !str_starts_with($bytes, 'ID3')) {
            return null;
        }

        $major = ord($bytes[3]);
        if ($major < 2 || $major > 4) {
            return null;
        }

        $flags = ord($bytes[5]);
        $tagSize = self::decodeSyncsafeInt(substr($bytes, 6, 4));
        if ($tagSize <= 0) {
            return null;
        }

        $globalUnsync = ($flags & 0x80) !== 0;
        $hasExtHeader = ($flags & 0x40) !== 0;

        $tagBody = substr($bytes, 10, min($tagSize, $totalLen - 10));
        if ($globalUnsync && $major <= 3) {
            $tagBody = str_replace("\xFF\x00", "\xFF", $tagBody);
        }

        $bodyLen = strlen($tagBody);
        $offset = 0;

        // Skip extended header if present (v2.3 / v2.4)
        if ($hasExtHeader && $major >= 3 && $bodyLen >= 4) {
            if ($major === 3) {
                $extSize = self::decodeBigEndianUint32(substr($tagBody, 0, 4));
                $offset += 4 + $extSize;
            } else {
                $extSize = self::decodeSyncsafeInt(substr($tagBody, 0, 4));
                $offset += $extSize;
            }
            if ($offset < 0 || $offset >= $bodyLen) {
                return null;
            }
        }

        $fallback = null;

        while ($offset < $bodyLen) {
            if ($major === 2) {
                if ($offset + 6 > $bodyLen) {
                    break;
                }
                $frameId = substr($tagBody, $offset, 3);
                if ($frameId === "\x00\x00\x00" || preg_match('/^[A-Z0-9]{3}$/', $frameId) !== 1) {
                    break;
                }
                $frameSize = (ord($tagBody[$offset + 3]) << 16)
                    | (ord($tagBody[$offset + 4]) << 8)
                    | ord($tagBody[$offset + 5]);
                $offset += 6;

                if ($frameSize <= 0 || ($offset + $frameSize) > $bodyLen) {
                    // Reject truncated frames (e.g. >512 KiB high-res covers) so partial images are never cached
                    break;
                }
                if ($frameId === 'PIC' && $frameSize > 6) {
                    $payload = substr($tagBody, $offset, $frameSize);
                    $parsed = self::parseId3PicFrame($payload);
                    if ($parsed !== null) {
                        if ($parsed['picType'] === 0x03) {
                            return ['bytes' => $parsed['bytes'], 'mime' => $parsed['mime']];
                        }
                        if ($fallback === null) {
                            $fallback = ['bytes' => $parsed['bytes'], 'mime' => $parsed['mime']];
                        }
                    }
                }
                $offset += $frameSize;
            } else {
                if ($offset + 10 > $bodyLen) {
                    break;
                }
                $frameId = substr($tagBody, $offset, 4);
                if ($frameId === "\x00\x00\x00\x00" || preg_match('/^[A-Z0-9]{4}$/', $frameId) !== 1) {
                    break;
                }

                $sizeBytes = substr($tagBody, $offset + 4, 4);
                if ($major === 4) {
                    $hasHighBit = ((ord($sizeBytes[0]) | ord($sizeBytes[1]) | ord($sizeBytes[2]) | ord($sizeBytes[3])) & 0x80) !== 0;
                    $frameSize = $hasHighBit
                        ? self::decodeBigEndianUint32($sizeBytes)
                        : self::decodeSyncsafeInt($sizeBytes);
                    // Fallback to big-endian if syncsafe produces an invalid size on non-compliant v2.4 writers
                    if ($frameSize <= 0) {
                        $frameSize = self::decodeBigEndianUint32($sizeBytes);
                    }
                } else {
                    $frameSize = self::decodeBigEndianUint32($sizeBytes);
                }

                $frameFlags2 = ord($tagBody[$offset + 9]);
                $offset += 10;

                if ($frameSize <= 0 || ($offset + $frameSize) > $bodyLen) {
                    // Reject truncated frames (e.g. >512 KiB high-res covers) so partial images are never cached
                    break;
                }

                if ($frameId === 'APIC' && $frameSize > 4) {
                    $payload = substr($tagBody, $offset, $frameSize);
                    if ($major === 4) {
                        // Data Length Indicator (bit 0) precedes frame data by 4 syncsafe bytes
                        if (($frameFlags2 & 0x01) !== 0 && strlen($payload) > 4) {
                            $payload = substr($payload, 4);
                        }
                        // Unsynchronisation (frame bit 1 or legacy global tag flag 0x80)
                        if (($frameFlags2 & 0x02) !== 0 || $globalUnsync) {
                            $payload = str_replace("\xFF\x00", "\xFF", $payload);
                        }
                    }

                    $parsed = self::parseId3ApicFrame($payload);
                    if ($parsed !== null) {
                        if ($parsed['picType'] === 0x03) {
                            return ['bytes' => $parsed['bytes'], 'mime' => $parsed['mime']];
                        }
                        if ($fallback === null) {
                            $fallback = ['bytes' => $parsed['bytes'], 'mime' => $parsed['mime']];
                        }
                    }
                }
                $offset += $frameSize;
            }
        }

        return $fallback;
    }

    /**
     * @return array{bytes: string, mime: string, picType: int}|null
     */
    private static function parseId3ApicFrame(string $payload): ?array
    {
        $len = strlen($payload);
        if ($len < 6) {
            return null;
        }

        $encoding = ord($payload[0]);
        $mimeEnd = strpos($payload, "\x00", 1);
        if ($mimeEnd === false || $mimeEnd + 2 >= $len) {
            return null;
        }

        $picType = ord($payload[$mimeEnd + 1]);
        $descStart = $mimeEnd + 2;
        $imgStart = self::skipNullTerminatedText($payload, $descStart, $encoding);
        if ($imgStart === null || $imgStart >= $len) {
            return null;
        }

        $imgBytes = substr($payload, $imgStart);
        $mime = self::detectImageMime($imgBytes);
        if ($mime === null) {
            return null;
        }

        return ['bytes' => $imgBytes, 'mime' => $mime, 'picType' => $picType];
    }

    /**
     * @return array{bytes: string, mime: string, picType: int}|null
     */
    private static function parseId3PicFrame(string $payload): ?array
    {
        $len = strlen($payload);
        if ($len < 7) {
            return null;
        }

        $encoding = ord($payload[0]);
        // Bytes 1..3 = 3-char image format (ignored in favor of real magic bytes)
        $picType = ord($payload[4]);
        $imgStart = self::skipNullTerminatedText($payload, 5, $encoding);
        if ($imgStart === null || $imgStart >= $len) {
            return null;
        }

        $imgBytes = substr($payload, $imgStart);
        $mime = self::detectImageMime($imgBytes);
        if ($mime === null) {
            return null;
        }

        return ['bytes' => $imgBytes, 'mime' => $mime, 'picType' => $picType];
    }

    /**
     * Advances past an ID3 null-terminated string (1-byte NUL for ISO-8859-1/UTF-8, 2-byte aligned NUL for UTF-16).
     */
    private static function skipNullTerminatedText(string $data, int $start, int $encoding): ?int
    {
        $len = strlen($data);
        if ($start >= $len) {
            return null;
        }

        if ($encoding === 1 || $encoding === 2) {
            // UTF-16 with BOM (1) or UTF-16BE (2): scan 2-byte code units for 0x00 0x00
            for ($pos = $start; $pos + 1 < $len; $pos += 2) {
                if ($data[$pos] === "\x00" && $data[$pos + 1] === "\x00") {
                    return $pos + 2;
                }
            }
            return null;
        }

        $nulPos = strpos($data, "\x00", $start);
        return $nulPos !== false ? ($nulPos + 1) : null;
    }

    /**
     * Walks MP4/M4A boxes: moov -> udta -> meta (skip 4B version/flags) -> ilst -> covr -> data (skip 8B header).
     *
     * @return array{bytes: string, mime: string}|null
     */
    private static function extractFromMp4(string $bytes): ?array
    {
        $totalLen = strlen($bytes);
        $moov = self::findMp4Box($bytes, 0, $totalLen, 'moov');
        if ($moov === null) {
            return null;
        }

        $udta = self::findMp4Box($bytes, $moov['start'], $moov['end'], 'udta');
        if ($udta === null) {
            return null;
        }

        $meta = self::findMp4Box($bytes, $udta['start'], $udta['end'], 'meta');
        if ($meta === null || ($meta['start'] + 4) > $meta['end']) {
            return null;
        }

        // 'meta' is a FullBox with 4-byte version/flags before child boxes
        $ilst = self::findMp4Box($bytes, $meta['start'] + 4, $meta['end'], 'ilst');
        if ($ilst === null) {
            return null;
        }

        $covr = self::findMp4Box($bytes, $ilst['start'], $ilst['end'], 'covr');
        if ($covr === null) {
            return null;
        }

        // Walk one or more 'data' atoms inside 'covr'
        $pos = $covr['start'];
        while ($pos + 8 <= $covr['end']) {
            $dataBox = self::findMp4Box($bytes, $pos, $covr['end'], 'data');
            if ($dataBox === null) {
                break;
            }
            // Reject truncated leaf 'data' atoms so partial high-res images are never extracted/cached
            if ($dataBox['truncated']) {
                break;
            }
            $payloadStart = $dataBox['start'] + 8; // skip 4B data type + 4B locale
            if ($payloadStart < $dataBox['end']) {
                $imgBytes = substr($bytes, $payloadStart, $dataBox['end'] - $payloadStart);
                $mime = self::detectImageMime($imgBytes);
                if ($mime !== null) {
                    return ['bytes' => $imgBytes, 'mime' => $mime];
                }
            }
            if ($dataBox['end'] <= $pos) {
                break;
            }
            $pos = $dataBox['end'];
        }

        return null;
    }

    /**
     * Finds the first MP4 box of $targetType within [$start, $end).
     * Clamps child end offset to $end so partial 512 KiB prefixes still parse leading moov/covr boxes cleanly,
     * while flagging 'truncated' => true whenever the box extends past $end.
     *
     * @return array{start: int, end: int, truncated: bool}|null Payload [start, end)
     */
    private static function findMp4Box(string $bytes, int $start, int $end, string $targetType): ?array
    {
        $pos = $start;
        while ($pos + 8 <= $end) {
            $size32 = self::decodeBigEndianUint32(substr($bytes, $pos, 4));
            $type = substr($bytes, $pos + 4, 4);
            $headerLen = 8;

            if ($size32 === 1) {
                if ($pos + 16 > $end) {
                    break;
                }
                $unpacked = unpack('J', substr($bytes, $pos + 8, 8));
                $boxSize = is_array($unpacked) ? (int) $unpacked[1] : 0;
                $headerLen = 16;
            } elseif ($size32 === 0) {
                $boxSize = $end - $pos;
            } else {
                $boxSize = $size32;
            }

            if ($boxSize < $headerLen) {
                break;
            }

            $rawEnd = $pos + $boxSize;
            $truncated = $rawEnd > $end;
            $boxEnd = min($end, $rawEnd);
            if ($type === $targetType) {
                return ['start' => $pos + $headerLen, 'end' => $boxEnd, 'truncated' => $truncated];
            }

            if ($boxEnd <= $pos) {
                break;
            }
            $pos = $boxEnd;
        }

        return null;
    }

    /**
     * Walks FLAC metadata blocks looking for block type 6 (METADATA_BLOCK_PICTURE).
     * Prefers picture type 3 (Front Cover) when multiple picture blocks exist.
     *
     * @return array{bytes: string, mime: string}|null
     */
    private static function extractFromFlac(string $bytes): ?array
    {
        $totalLen = strlen($bytes);
        if ($totalLen < 8 || !str_starts_with($bytes, 'fLaC')) {
            return null;
        }

        $offset = 4;
        $fallback = null;

        while ($offset + 4 <= $totalLen) {
            $headerByte = ord($bytes[$offset]);
            $isLast = ($headerByte & 0x80) !== 0;
            $blockType = $headerByte & 0x7F;
            $blockLen = (ord($bytes[$offset + 1]) << 16)
                | (ord($bytes[$offset + 2]) << 8)
                | ord($bytes[$offset + 3]);

            $blockStart = $offset + 4;
            $blockEnd = $blockStart + $blockLen;

            if ($blockEnd > $totalLen) {
                break;
            }

            if ($blockType === 6 && $blockLen >= 32) {
                $cursor = $blockStart;
                $picType = self::decodeBigEndianUint32(substr($bytes, $cursor, 4));
                $cursor += 4;

                $mimeLen = self::decodeBigEndianUint32(substr($bytes, $cursor, 4));
                $cursor += 4 + $mimeLen;

                if ($cursor + 4 <= $blockEnd) {
                    $descLen = self::decodeBigEndianUint32(substr($bytes, $cursor, 4));
                    $cursor += 4 + $descLen + 16; // skip description + width/height/depth/colors (16B)

                    if ($cursor + 4 <= $blockEnd) {
                        $picDataLen = self::decodeBigEndianUint32(substr($bytes, $cursor, 4));
                        $cursor += 4;

                        if ($picDataLen >= self::MIN_IMAGE_BYTES && ($cursor + $picDataLen) <= $blockEnd) {
                            $imgBytes = substr($bytes, $cursor, $picDataLen);
                            $mime = self::detectImageMime($imgBytes);
                            if ($mime !== null) {
                                if ($picType === 3) {
                                    return ['bytes' => $imgBytes, 'mime' => $mime];
                                }
                                if ($fallback === null) {
                                    $fallback = ['bytes' => $imgBytes, 'mime' => $mime];
                                }
                            }
                        }
                    }
                }
            }

            $offset = $blockEnd;
            if ($isLast) {
                break;
            }
        }

        return $fallback;
    }

    private static function decodeSyncsafeInt(string $fourBytes): int
    {
        return ((ord($fourBytes[0]) & 0x7F) << 21)
            | ((ord($fourBytes[1]) & 0x7F) << 14)
            | ((ord($fourBytes[2]) & 0x7F) << 7)
            | (ord($fourBytes[3]) & 0x7F);
    }

    private static function decodeBigEndianUint32(string $fourBytes): int
    {
        $unpacked = unpack('N', $fourBytes);
        return is_array($unpacked) ? (int) $unpacked[1] : 0;
    }
}
