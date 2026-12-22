import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp, type AppInstance } from '../app.js';
import { loadConfig } from '../config.js';
import { normalizeAudioMime } from '../services/sync.js';
import { GOOGLE_DRIVE_READONLY_SCOPE } from '../types.js';

function rawHttpRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

describe('Black Music Backend API', () => {
  let tempDir: string;
  let instance: AppInstance;
  let server: http.Server;
  let port: number;
  let baseUrl: string;

  const validTrackId1 = '1AbCdEfGhIjKlMnOpQrStUvWxYz';
  const validTrackId2 = '2ZyXwVuTsRqPoNmLkJiHgFeDcBa';
  const badMimeTrackId = '3PdfSecretTaxDocumentDriveId';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'black-music-api-test-'));
    instance = createApp({
      host: '127.0.0.1',
      port: 0,
      dataDir: tempDir,
      googleClientId: null,
      googleClientSecret: null,
      appEncryptionKey: null,
    });

    await new Promise<void>((resolve) => {
      server = instance.app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        port = addr.port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Seed local tracks directly into SQLite for library, playlist, history, and stream tests
    const now = new Date().toISOString();
    const insertTrack = instance.db.prepare(
      `INSERT INTO tracks (
        id, name, title, artist, album, mime_type, size_bytes, duration_ms,
        folder_id, folder_path, thumbnail_url, md5_checksum,
        is_favorite, play_count, last_played_at, drive_modified_time,
        is_available, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, 0, NULL, ?, 1, ?, ?)`
    );

    insertTrack.run(
      validTrackId1,
      'Daft Punk - One More Time.mp3',
      'One More Time',
      'Daft Punk',
      'Discovery',
      'audio/mpeg',
      1048576,
      320000,
      'FolderId1234567890',
      'Daft Punk/Discovery',
      now,
      now,
      now
    );
    insertTrack.run(
      validTrackId2,
      'Nujabes - Feather.flac',
      'Feather',
      'Nujabes',
      'Modal Soul',
      'audio/flac',
      2097152,
      175000,
      'FolderId1234567890',
      'Nujabes/Modal Soul',
      now,
      now,
      now
    );
    insertTrack.run(
      badMimeTrackId,
      'taxes.pdf',
      'taxes',
      'Unknown Artist',
      'Unknown Album',
      'application/pdf',
      4096,
      null,
      'FolderId1234567890',
      '',
      now,
      now,
      now
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    instance.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/health returns ok and mandatory security headers without x-powered-by', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);

    const body = (await res.json()) as { status: string; version: string };
    assert.equal(body.status, 'ok');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-site');
    assert.ok(res.headers.get('permissions-policy')?.includes('camera=()'));
    assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'self'"));
  });

  it('rejects disallowed Host headers (DNS rebinding) with 403', async () => {
    const res = await rawHttpRequest({
      port,
      path: '/api/health',
      headers: { Host: 'evil-rebind.example:3001' },
    });
    assert.equal(res.statusCode, 403);
    const body = JSON.parse(res.body) as { error: { code: string } };
    assert.equal(body.error.code, 'FORBIDDEN_HOST');
  });

  it('rejects cross-site Origin and Sec-Fetch-Site: cross-site on /api with 403, while allowing top-level SPA navigation', async () => {
    const resOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(resOrigin.status, 403);

    const resFetchSite = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(resFetchSite.status, 403);

    // Mutating /api endpoint with Sec-Fetch-Site: cross-site MUST be blocked (403)
    const resMutateCrossSite = await fetch(`${baseUrl}/api/playlists`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ name: 'Blocked' }),
    });
    assert.equal(resMutateCrossSite.status, 403);

    // Top-level SPA redirect navigation after Google OAuth MUST NOT be blocked with 403
    const resSpaNav = await fetch(`${baseUrl}/settings?auth=success`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.notEqual(resSpaNav.status, 403);
  });

  it('rejects missing or non-JSON Content-Type on ALL mutating /api requests with 415', async () => {
    const resForm = await fetch(`${baseUrl}/api/playlists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'name=CSRF+Playlist',
    });
    assert.equal(resForm.status, 415);

    // Empty-body mutating request missing Content-Type MUST also return 415
    const resMissingCt = await fetch(`${baseUrl}/api/drive/sync`, {
      method: 'POST',
    });
    assert.equal(resMissingCt.status, 415);

    const resDeleteMissingCt = await fetch(`${baseUrl}/api/playlists/12345678-1234-1234-1234-1234567890ab`, {
      method: 'DELETE',
    });
    assert.equal(resDeleteMissingCt.status, 415);
  });

  it('stores clientSecret encrypted in SQLite and never exposes it in GET /api/auth/status', async () => {
    const secretPlain = 'TEST-SECRET-never-expose-me-9999';
    const saveRes = await fetch(`${baseUrl}/api/auth/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: '123456-test.apps.googleusercontent.com',
        clientSecret: secretPlain,
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedText = await saveRes.text();
    assert.ok(!savedText.includes(secretPlain), 'POST /api/auth/config response must never contain clientSecret');

    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.ok(!statusText.includes(secretPlain), 'GET /api/auth/status response must never contain clientSecret');

    const statusJson = JSON.parse(statusText) as {
      configured: boolean;
      configSource: string;
      clientId: string;
      hasClientSecret: boolean;
      authenticated: boolean;
    };
    assert.equal(statusJson.configured, true);
    assert.equal(statusJson.configSource, 'db');
    assert.equal(statusJson.clientId, '123456-test.apps.googleusercontent.com');
    assert.equal(statusJson.hasClientSecret, true);
    assert.equal(statusJson.authenticated, false);

    // Verify encrypted at rest in SQLite
    const rawRow = instance.db
      .prepare("SELECT value, is_encrypted FROM settings WHERE key = 'client_secret'")
      .get() as { value: string; is_encrypted: number };
    assert.equal(rawRow.is_encrypted, 1);
    assert.ok(rawRow.value.startsWith('v1:'), 'client_secret in DB must be AES-256-GCM v1 envelope');
    assert.notEqual(rawRow.value, secretPlain);
  });

  it('generates PKCE + state OAuth URL with drive.readonly only, and rejects invalid/replayed callback state with 400', async () => {
    const urlRes = await fetch(`${baseUrl}/api/auth/url`);
    assert.equal(urlRes.status, 200);
    const { url } = (await urlRes.json()) as { url: string };

    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://accounts.google.com');
    assert.equal(parsed.pathname, '/o/oauth2/v2/auth');
    assert.equal(parsed.searchParams.get('scope'), GOOGLE_DRIVE_READONLY_SCOPE);
    assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
    assert.ok((parsed.searchParams.get('code_challenge') ?? '').length >= 40);
    const state = parsed.searchParams.get('state') ?? '';
    assert.ok(state.length >= 40);

    // Reject unknown state with 400
    const badStateRes = await fetch(
      `${baseUrl}/api/auth/callback?state=invalid-state-value&code=abc`,
      { redirect: 'manual' }
    );
    assert.equal(badStateRes.status, 400);

    // Consume valid state (with access_denied so no external Google call happens)
    const firstCallback = await fetch(
      `${baseUrl}/api/auth/callback?state=${encodeURIComponent(state)}&error=access_denied`,
      { redirect: 'manual' }
    );
    assert.equal(firstCallback.status, 302);

    // Replay the exact same state -> MUST fail with 400 (single-use)
    const replayCallback = await fetch(
      `${baseUrl}/api/auth/callback?state=${encodeURIComponent(state)}&code=replayed-code`,
      { redirect: 'manual' }
    );
    assert.equal(replayCallback.status, 400);
  });

  it('supports tracks, favorites, play history, playlists CRUD, and library stats', async () => {
    // List tracks with search
    const listRes = await fetch(`${baseUrl}/api/tracks?q=Daft&sort=title&order=asc`);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { tracks: Array<{ id: string; title: string }>; total: number };
    assert.equal(listData.total, 1);
    assert.equal(listData.tracks[0].id, validTrackId1);

    // Favorite toggle
    const favRes = await fetch(`${baseUrl}/api/tracks/${validTrackId1}/favorite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFavorite: true }),
    });
    assert.equal(favRes.status, 200);
    const favTrack = (await favRes.json()) as { isFavorite: boolean };
    assert.equal(favTrack.isFavorite, true);

    // Record plays & inspect history
    const play1 = await fetch(`${baseUrl}/api/tracks/${validTrackId1}/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationMs: 321000 }),
    });
    assert.equal(play1.status, 200);
    const playedTrack = (await play1.json()) as { playCount: number; durationMs: number };
    assert.equal(playedTrack.playCount, 1);
    assert.equal(playedTrack.durationMs, 321000);

    await fetch(`${baseUrl}/api/tracks/${validTrackId1}/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const histDeduped = (await (await fetch(`${baseUrl}/api/history?dedupe=true`)).json()) as {
      items: Array<{ track: { id: string } }>;
    };
    assert.equal(histDeduped.items.length, 1);
    assert.equal(histDeduped.items[0].track.id, validTrackId1);

    const histRaw = (await (await fetch(`${baseUrl}/api/history?dedupe=false`)).json()) as {
      items: Array<{ track: { id: string } }>;
    };
    assert.equal(histRaw.items.length, 2);

    // Playlists CRUD + add/remove track
    const createPlRes = await fetch(`${baseUrl}/api/playlists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Late Night Coding',
        description: 'Focus beats',
        coverColor: '#1DB954',
      }),
    });
    assert.equal(createPlRes.status, 201);
    const playlist = (await createPlRes.json()) as { id: string; name: string };
    assert.equal(playlist.name, 'Late Night Coding');

    const patchPlRes = await fetch(`${baseUrl}/api/playlists/${playlist.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Midnight Synth' }),
    });
    assert.equal(patchPlRes.status, 200);
    const updatedPl = (await patchPlRes.json()) as { name: string };
    assert.equal(updatedPl.name, 'Midnight Synth');

    const addTrackRes = await fetch(`${baseUrl}/api/playlists/${playlist.id}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackId: validTrackId1 }),
    });
    assert.equal(addTrackRes.status, 201);
    const plDetail = (await addTrackRes.json()) as { trackCount: number; tracks: Array<{ track: { id: string } }> };
    assert.equal(plDetail.trackCount, 1);
    assert.equal(plDetail.tracks[0].track.id, validTrackId1);

    // Library stats
    const statsRes = await fetch(`${baseUrl}/api/library/stats`);
    assert.equal(statsRes.status, 200);
    const stats = (await statsRes.json()) as {
      totalTracks: number;
      totalFavorites: number;
      totalPlaylists: number;
    };
    assert.equal(stats.totalTracks, 3);
    assert.equal(stats.totalFavorites, 1);
    assert.equal(stats.totalPlaylists, 1);

    // Sort by recent alias (last_played_at)
    const recentRes = await fetch(`${baseUrl}/api/tracks?sort=recent&order=desc`);
    assert.equal(recentRes.status, 200);
    const recentData = (await recentRes.json()) as { tracks: Array<{ id: string }> };
    assert.equal(recentData.tracks[0].id, validTrackId1);

    // Remove track & delete playlist (with Content-Type: application/json)
    const remTrackRes = await fetch(
      `${baseUrl}/api/playlists/${playlist.id}/tracks/${validTrackId1}`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      }
    );
    assert.equal(remTrackRes.status, 200);
    const plAfterRem = (await remTrackRes.json()) as { trackCount: number };
    assert.equal(plAfterRem.trackCount, 0);

    const delPlRes = await fetch(`${baseUrl}/api/playlists/${playlist.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(delPlRes.status, 200);
  });

  it('GET /api/stream/:id enforces ID format (400), DB lookup (404), audio MIME allowlist (403), and strict Range (416)', async () => {
    // Invalid ID -> 400
    const badId = await fetch(`${baseUrl}/api/stream/short`);
    assert.equal(badId.status, 400);

    // Unknown valid-format ID -> 404 (no arbitrary Drive file proxying)
    const unknownId = await fetch(`${baseUrl}/api/stream/UnknownValidDriveId12345`);
    assert.equal(unknownId.status, 404);

    // Track in DB with non-audio MIME -> 403
    const badMime = await fetch(`${baseUrl}/api/stream/${badMimeTrackId}`);
    assert.equal(badMime.status, 403);

    // Malformed multi-range header -> 416
    const malformedRange = await fetch(`${baseUrl}/api/stream/${validTrackId1}`, {
      headers: { Range: 'bytes=0-100, 200-300' },
    });
    assert.equal(malformedRange.status, 416);

    // Out-of-bounds range -> 416 with Content-Range
    const outOfBoundsRange = await fetch(`${baseUrl}/api/stream/${validTrackId1}`, {
      headers: { Range: 'bytes=99999999-' },
    });
    assert.equal(outOfBoundsRange.status, 416);
    assert.equal(outOfBoundsRange.headers.get('content-range'), 'bytes */1048576');
  });

  it('survives mid-transfer client abort on /api/stream/:id without uncaught AbortError crash', async () => {
    const origFetchAudioStream = instance.drive.fetchAudioStream.bind(instance.drive);
    let abortedObserved = false;

    instance.drive.fetchAudioStream = async (
      _fileId: string,
      _rangeHeader: string | undefined,
      signal: AbortSignal
    ): Promise<Response> => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          // Send an initial audio chunk so response headers + body are actively streaming
          controller.enqueue(new Uint8Array(4096).fill(0x41));
          const onAbort = () => {
            abortedObserved = true;
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            controller.error(abortErr);
          };
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener('abort', onAbort, { once: true });
          }
        },
      });

      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Length': '1048576',
        },
      });
    };

    try {
      await new Promise<void>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'GET',
            path: `/api/stream/${validTrackId1}`,
          },
          (res) => {
            assert.equal(res.statusCode, 200);
            res.once('data', () => {
              // Abruptly sever the client TCP socket mid-stream
              req.destroy();
              res.destroy();
              resolve();
            });
          }
        );
        req.on('error', (err: NodeJS.ErrnoException) => {
          if (err.code !== 'ECONNRESET') {
            reject(err);
          }
        });
        req.end();
      });

      // Wait briefly for any async AbortError events to settle
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(abortedObserved, true, 'Upstream AbortController signal must abort on client disconnect');

      // Server must remain alive and healthy
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as { status: string };
      assert.equal(healthBody.status, 'ok');
    } finally {
      instance.drive.fetchAudioStream = origFetchAudioStream;
    }
  });

  it('GET /api/stream/:id rejects upstream non-audio Content-Type with 403 UPSTREAM_NON_AUDIO', async () => {
    const origFetchAudioStream = instance.drive.fetchAudioStream.bind(instance.drive);

    instance.drive.fetchAudioStream = async (): Promise<Response> => {
      return new Response('<html>not audio</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    };

    try {
      const res = await fetch(`${baseUrl}/api/stream/${validTrackId1}`);
      assert.equal(res.status, 403);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, 'UPSTREAM_NON_AUDIO');
    } finally {
      instance.drive.fetchAudioStream = origFetchAudioStream;
    }
  });

  it('normalizeAudioMime rejects explicit non-audio MIMEs even with .mp3 extension', () => {
    assert.equal(normalizeAudioMime('application/pdf', 'secret.mp3'), null);
    assert.equal(normalizeAudioMime('text/html', 'payload.mp3'), null);
    assert.equal(normalizeAudioMime('application/vnd.google-apps.document', 'notes.mp3'), null);
    assert.equal(normalizeAudioMime('image/png', 'cover.flac'), null);

    // Allowed fallbacks: empty, application/octet-stream, or audio/* subtypes
    assert.equal(normalizeAudioMime('', 'song.mp3'), 'audio/mpeg');
    assert.equal(normalizeAudioMime('application/octet-stream', 'lossless.flac'), 'audio/flac');
    assert.equal(normalizeAudioMime('audio/x-mpeg', 'track.mp3'), 'audio/mpeg');
    assert.equal(normalizeAudioMime('audio/mpeg', 'no-ext'), 'audio/mpeg');
  });

  it('GET /api/drive/folders supports global search when q is provided and parentId is omitted', async () => {
    const origGetToken = instance.oauth.getValidAccessToken.bind(instance.oauth);
    const origFetch = globalThis.fetch;
    const capturedUrls: string[] = [];

    instance.oauth.getValidAccessToken = async () => 'mock-access-token';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith('https://www.googleapis.com/drive/v3/files')) {
        capturedUrls.push(urlStr);
        return new Response(
          JSON.stringify({
            files: [{ id: 'FolderMatch123456', name: 'Jazz Classics', parents: ['Parent1234567890'] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      // Global search: q present, parentId omitted -> no "'...' in parents"
      const globalRes = await fetch(`${baseUrl}/api/drive/folders?q=Jazz`);
      assert.equal(globalRes.status, 200);
      assert.equal(capturedUrls.length, 1);
      const qGlobal = new URL(capturedUrls[0]).searchParams.get('q') ?? '';
      assert.ok(!qGlobal.includes('in parents'), `Expected global search without in parents, got: ${qGlobal}`);
      assert.ok(qGlobal.includes("name contains 'Jazz'"));

      // Default listing: both parentId and q omitted -> "'root' in parents"
      const rootRes = await fetch(`${baseUrl}/api/drive/folders`);
      assert.equal(rootRes.status, 200);
      assert.equal(capturedUrls.length, 2);
      const qRoot = new URL(capturedUrls[1]).searchParams.get('q') ?? '';
      assert.ok(qRoot.includes("'root' in parents"), `Expected root parent clause, got: ${qRoot}`);

      // Invalid parentId still rejected with 400
      const invalidRes = await fetch(`${baseUrl}/api/drive/folders?parentId=bad`);
      assert.equal(invalidRes.status, 400);

      // Verify fetchAudioStream appends supportsAllDrives=true
      await instance.drive.fetchAudioStream(validTrackId1, undefined, new AbortController().signal);
      assert.equal(capturedUrls.length, 3);
      assert.equal(
        capturedUrls[2],
        `https://www.googleapis.com/drive/v3/files/${validTrackId1}?alt=media&supportsAllDrives=true`
      );
    } finally {
      globalThis.fetch = origFetch;
      instance.oauth.getValidAccessToken = origGetToken;
    }
  });

  it('loadConfig falls back on empty GOOGLE_REDIRECT_URI and rejects non-loopback origins', () => {
    const prevRedirect = process.env.GOOGLE_REDIRECT_URI;
    try {
      process.env.GOOGLE_REDIRECT_URI = '';
      const cfg = loadConfig({ port: 3001, dataDir: tempDir });
      assert.equal(cfg.googleRedirectUri, 'http://127.0.0.1:3001/api/auth/callback');

      assert.throws(() => {
        loadConfig({ clientOrigin: 'https://evil.example', dataDir: tempDir });
      });
      assert.throws(() => {
        loadConfig({ googleRedirectUri: 'https://evil.example/callback', dataDir: tempDir });
      });
    } finally {
      if (prevRedirect === undefined) {
        delete process.env.GOOGLE_REDIRECT_URI;
      } else {
        process.env.GOOGLE_REDIRECT_URI = prevRedirect;
      }
    }
  });
});
