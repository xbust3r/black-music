import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';
import { safeLog } from '../middleware/security.js';
import { isValidDriveId, type DriveService } from '../services/drive.js';
import type { LibraryService } from '../services/library.js';
import { ALLOWED_AUDIO_MIMES, type ApiErrorResponse } from '../types.js';

const RANGE_HEADER_REGEX = /^bytes=(\d+)-(\d*)$/;
const CONTENT_LENGTH_REGEX = /^\d+$/;
const CONTENT_RANGE_REGEX = /^bytes \d+-\d+\/(\d+|\*)$/;

function parseAndValidateRange(
  rawRange: string,
  sizeBytes: number
): { valid: true; header: string } | { valid: false } {
  const match = RANGE_HEADER_REGEX.exec(rawRange.trim());
  if (!match) {
    return { valid: false };
  }

  const start = Number(match[1]);
  const hasEnd = match[2].length > 0;
  let end = hasEnd ? Number(match[2]) : undefined;

  if (!Number.isSafeInteger(start) || start < 0) {
    return { valid: false };
  }
  if (end !== undefined && (!Number.isSafeInteger(end) || end < start)) {
    return { valid: false };
  }

  if (sizeBytes > 0) {
    if (start >= sizeBytes) {
      return { valid: false };
    }
    if (end !== undefined && end >= sizeBytes) {
      end = sizeBytes - 1;
    }
  }

  return {
    valid: true,
    header: `bytes=${start}-${end !== undefined ? end : ''}`,
  };
}

function isExpectedStreamAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = err as { name?: string; code?: string };
  return (
    e.name === 'AbortError' ||
    e.code === 'ABORT_ERR' ||
    e.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
    e.code === 'ERR_STREAM_DESTROYED' ||
    e.code === 'ECONNRESET' ||
    e.code === 'EPIPE'
  );
}

export function createStreamRouter(library: LibraryService, drive: DriveService): Router {
  const router = Router();

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const trackId = req.params.id;

      // 1. Validate :id format first
      if (!isValidDriveId(trackId)) {
        throw new AppError(400, 'INVALID_TRACK_ID', 'Invalid track ID format');
      }

      // 2. Always lookup in local SQLite tracks table (is_available = 1)
      const track = library.getRawAvailableTrack(trackId);
      if (!track) {
        throw new AppError(404, 'TRACK_NOT_FOUND', 'Track not found in local library');
      }

      // 3. Re-validate stored Drive file ID
      if (!isValidDriveId(track.id)) {
        throw new AppError(403, 'FORBIDDEN_TRACK', 'Track ID failed security validation');
      }

      // 4. Enforce strict audio MIME allowlist
      const normalizedMime = track.mime_type.trim().toLowerCase();
      if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
        throw new AppError(403, 'UNSUPPORTED_AUDIO_MIME', 'Track MIME type is not an allowlisted audio type');
      }

      // 5. Strict Range header validation
      let sanitizedRange: string | undefined;
      const rawRangeHeader = req.headers.range;
      if (rawRangeHeader !== undefined) {
        if (typeof rawRangeHeader !== 'string') {
          if (track.size_bytes > 0) {
            res.setHeader('Content-Range', `bytes */${track.size_bytes}`);
          }
          res.status(416).json({
            error: {
              code: 'RANGE_NOT_SATISFIABLE',
              message: 'Malformed Range header',
            },
          } satisfies ApiErrorResponse);
          return;
        }

        const parsed = parseAndValidateRange(rawRangeHeader, Number(track.size_bytes ?? 0));
        if (!parsed.valid) {
          if (track.size_bytes > 0) {
            res.setHeader('Content-Range', `bytes */${track.size_bytes}`);
          }
          res.status(416).json({
            error: {
              code: 'RANGE_NOT_SATISFIABLE',
              message: 'Requested byte range is invalid or out of bounds',
            },
          } satisfies ApiErrorResponse);
          return;
        }
        sanitizedRange = parsed.header;
      }

      // 6. AbortController tied strictly to response close before completion (client disconnect)
      const abortController = new AbortController();
      const abortOnClose = () => {
        if (!res.writableEnded && !abortController.signal.aborted) {
          abortController.abort();
        }
      };
      res.on('close', abortOnClose);

      try {
        let upstreamRes = await drive.fetchAudioStream(
          track.id,
          sanitizedRange,
          abortController.signal,
          false
        );

        // Retry once on 401 after forcing token refresh
        if (upstreamRes.status === 401) {
          await upstreamRes.body?.cancel().catch(() => {});
          upstreamRes = await drive.fetchAudioStream(
            track.id,
            sanitizedRange,
            abortController.signal,
            true
          );
        }

        if (upstreamRes.status === 401) {
          await upstreamRes.body?.cancel().catch(() => {});
          throw new AppError(401, 'DRIVE_UNAUTHORIZED', 'Google Drive session expired');
        }
        if (upstreamRes.status === 403) {
          await upstreamRes.body?.cancel().catch(() => {});
          throw new AppError(403, 'DRIVE_FORBIDDEN', 'Google Drive denied access to audio file');
        }
        if (upstreamRes.status === 404) {
          await upstreamRes.body?.cancel().catch(() => {});
          throw new AppError(404, 'DRIVE_FILE_NOT_FOUND', 'Audio file not found in Google Drive');
        }
        if (upstreamRes.status === 416) {
          await upstreamRes.body?.cancel().catch(() => {});
          if (track.size_bytes > 0) {
            res.setHeader('Content-Range', `bytes */${track.size_bytes}`);
          }
          res.status(416).json({
            error: {
              code: 'RANGE_NOT_SATISFIABLE',
              message: 'Range not satisfiable by upstream Drive',
            },
          } satisfies ApiErrorResponse);
          return;
        }
        if (!upstreamRes.ok || !upstreamRes.body) {
          await upstreamRes.body?.cancel().catch(() => {});
          safeLog('warn', 'Upstream Drive stream failed', { status: upstreamRes.status });
          throw new AppError(502, 'UPSTREAM_STREAM_ERROR', 'Failed to stream audio from Google Drive');
        }

        // Defense-in-depth: verify upstream Content-Type is audio/* or generic binary before piping
        const rawUpstreamContentType = upstreamRes.headers.get('content-type');
        if (rawUpstreamContentType) {
          const baseMime = rawUpstreamContentType.split(';')[0].trim().toLowerCase();
          if (
            baseMime !== '' &&
            !baseMime.startsWith('audio/') &&
            baseMime !== 'application/octet-stream'
          ) {
            await upstreamRes.body.cancel().catch(() => {});
            throw new AppError(403, 'UPSTREAM_NON_AUDIO', 'Upstream file is not audio');
          }
        }

        // 7. Safe response headers (always force allowlisted MIME type)
        const responseStatus = upstreamRes.status === 206 ? 206 : 200;
        res.status(responseStatus);
        res.setHeader('Content-Type', normalizedMime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, no-store');

        const upstreamLength = upstreamRes.headers.get('content-length');
        if (upstreamLength && CONTENT_LENGTH_REGEX.test(upstreamLength)) {
          res.setHeader('Content-Length', upstreamLength);
        }

        const upstreamContentRange = upstreamRes.headers.get('content-range');
        if (
          responseStatus === 206 &&
          upstreamContentRange &&
          CONTENT_RANGE_REGEX.test(upstreamContentRange)
        ) {
          res.setHeader('Content-Range', upstreamContentRange);
        }

        const nodeStream = Readable.fromWeb(
          upstreamRes.body as unknown as WebReadableStream<Uint8Array>
        );
        // Keep a persistent no-op error listener so late async AbortErrors after pipeline
        // teardown can NEVER surface as uncaught 'error' events and crash the server.
        nodeStream.on('error', () => {});

        try {
          await pipeline(nodeStream, res);
        } catch (streamErr) {
          if (!abortController.signal.aborted && !isExpectedStreamAbortError(streamErr)) {
            safeLog('warn', 'Audio stream pipe interrupted', {
              errorName: streamErr instanceof Error ? streamErr.name : 'StreamError',
            });
          }
          if (!res.writableEnded) {
            res.end();
          }
        } finally {
          if (!nodeStream.destroyed) {
            nodeStream.destroy();
          }
        }
      } catch (err) {
        if (abortController.signal.aborted || isExpectedStreamAbortError(err)) {
          if (!res.writableEnded) {
            res.end();
          }
          return;
        }
        throw err;
      } finally {
        res.off('close', abortOnClose);
      }
    })
  );

  return router;
}
