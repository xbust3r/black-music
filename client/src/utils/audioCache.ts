import { useEffect, useState } from 'react';
import { triggerOwnerAuthRequired } from '../api/client';
import type { Playlist, PlaylistDetail, Track } from '../types/api';
import {
  extractEmbeddedArtwork,
  validateArtworkBytes,
  type SafeArtworkMime,
} from './embeddedArtwork';
import { isSafeStreamUrl } from './format';

const DB_NAME = 'bm_audio_cache_v1';
const DB_VERSION = 3;
const STORE_NAME = 'tracks';
const INDEX_LAST_ACCESSED = 'by_lastAccessedAt';
const ARTWORK_STORE_NAME = 'artwork';
const ARTWORK_INDEX_CACHED_AT = 'by_cachedAt';
const OFFLINE_META_STORE_NAME = 'offline_meta';
const OFFLINE_SNAPSHOT_KEY = 'snapshot';
const MAX_CACHED_ARTWORKS = 200;
const EMBEDDED_ARTWORK_SCAN_BYTES = 524_288; // 512 KiB

const ALLOWED_ARTWORK_MIMES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const PREF_CACHE_ENABLED_KEY = 'bm_ui_cache_enabled';
const PREF_CACHE_MAX_MB_KEY = 'bm_ui_cache_max_mb';
const PREF_CACHE_SAVED_BYTES_KEY = 'bm_ui_cache_saved_bytes';

export type AudioCacheMaxMb = 150 | 300 | 500 | 1024 | 5120 | 0;
export const AUDIO_CACHE_LIMIT_OPTIONS: ReadonlyArray<AudioCacheMaxMb> = [
  150, 300, 500, 1024, 5120, 0,
];

export const MAX_SINGLE_TRACK_CACHE_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_CHUNK_REQUESTS = 20;

export const ALLOWED_AUDIO_MIMES: ReadonlySet<string> = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
  'audio/x-flac',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);

interface CachedTrackRecord {
  trackId: string;
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
  cachedAt: number;
  lastAccessedAt: number;
}

interface CachedArtworkRecord {
  trackId: string;
  blob: Blob;
  mimeType: SafeArtworkMime;
  cachedAt: number;
}

export interface OfflineLibrarySnapshot {
  username: string | null;
  tracks: Track[];
  playlists: Playlist[];
  playlistDetails?: Record<string, PlaylistDetail>;
  savedAt: number;
}

interface OfflineSnapshotRecord extends OfflineLibrarySnapshot {
  key: string;
}

export interface CachedAudioResult {
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
}

export interface AudioCacheStats {
  count: number;
  totalBytes: number;
  maxBytes: number;
  enabled: boolean;
  savedBytes: number;
}

interface InFlightDownload {
  promise: Promise<CachedAudioResult | null>;
  controller: AbortController;
  subscribers: number;
}

interface InFlightArtworkFetch {
  promise: Promise<string | null>;
  controller: AbortController;
}

const listeners = new Set<() => void>();
const inFlightDownloads = new Map<string, InFlightDownload>();
const artworkObjectUrls = new Map<string, string>();
const missingServerArtworkIds = new Set<string>();
const inFlightArtworkFetches = new Map<string, InFlightArtworkFetch>();
const artworkListenersByTrack = new Map<string, Set<() => void>>();
let knownArtworkIds: Set<string> | null = null;
let knownArtworkIdsPromise: Promise<Set<string>> | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;
let cacheEpoch = 0;

function notifyArtworkTrackListeners(trackId: string): void {
  const trackListeners = artworkListenersByTrack.get(trackId);
  if (!trackListeners) return;
  for (const listener of trackListeners) {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

function notifyAllArtworkListeners(): void {
  for (const trackListeners of artworkListenersByTrack.values()) {
    for (const listener of trackListeners) {
      try {
        listener();
      } catch {
        // Ignore individual subscriber errors
      }
    }
  }
}

function subscribeTrackArtwork(trackId: string, listener: () => void): () => void {
  let set = artworkListenersByTrack.get(trackId);
  if (!set) {
    set = new Set();
    artworkListenersByTrack.set(trackId, set);
  }
  set.add(listener);
  return () => {
    const existing = artworkListenersByTrack.get(trackId);
    if (!existing) return;
    existing.delete(listener);
    if (existing.size === 0) {
      artworkListenersByTrack.delete(trackId);
    }
  };
}

function ensureKnownArtworkIds(): Promise<Set<string>> {
  if (knownArtworkIds !== null) {
    return Promise.resolve(knownArtworkIds);
  }
  if (knownArtworkIdsPromise) {
    return knownArtworkIdsPromise;
  }

  const startEpoch = cacheEpoch;
  knownArtworkIdsPromise = (async (): Promise<Set<string>> => {
    const db = await openCacheDb();
    const ids = new Set<string>();
    if (db && db.objectStoreNames.contains(ARTWORK_STORE_NAME)) {
      try {
        const tx = db.transaction(ARTWORK_STORE_NAME, 'readonly');
        const keys = await idbRequest(tx.objectStore(ARTWORK_STORE_NAME).getAllKeys());
        for (const key of keys) {
          if (typeof key === 'string') {
            ids.add(key);
          }
        }
      } catch {
        // Ignore read error
      }
    }
    if (startEpoch === cacheEpoch) {
      // Merge any artwork IDs added while getAllKeys() was in flight
      for (const id of artworkObjectUrls.keys()) {
        ids.add(id);
      }
      knownArtworkIds = ids;
    }
    knownArtworkIdsPromise = null;
    return knownArtworkIds ?? ids;
  })();

  return knownArtworkIdsPromise;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

export function getAudioCacheEpoch(): number {
  return cacheEpoch;
}

export function isTrackDownloadInFlight(trackId: string): boolean {
  return inFlightDownloads.has(trackId);
}

export function subscribeAudioCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function normalizeAllowedAudioMime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.split(';')[0].trim().toLowerCase();
  return ALLOWED_AUDIO_MIMES.has(cleaned) ? cleaned : null;
}

export function isAudioCacheEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(PREF_CACHE_ENABLED_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function setAudioCacheEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(PREF_CACHE_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
  notifyListeners();
}

export function getAudioCacheMaxMb(): AudioCacheMaxMb {
  try {
    const raw = window.localStorage.getItem(PREF_CACHE_MAX_MB_KEY);
    if (raw === null) return 300;
    const parsed = Number.parseInt(raw, 10);
    if (
      parsed === 150 ||
      parsed === 300 ||
      parsed === 500 ||
      parsed === 1024 ||
      parsed === 5120 ||
      parsed === 0
    ) {
      return parsed;
    }
    return 300;
  } catch {
    return 300;
  }
}

export function getAudioCacheMaxBytes(): number {
  const mb = getAudioCacheMaxMb();
  return mb === 0 ? 0 : mb * 1024 * 1024;
}

export function getBandwidthSavedBytes(): number {
  try {
    const raw = window.localStorage.getItem(PREF_CACHE_SAVED_BYTES_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

export function recordBandwidthSaved(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return getBandwidthSavedBytes();
  }
  const next = getBandwidthSavedBytes() + Math.floor(bytes);
  try {
    window.localStorage.setItem(PREF_CACHE_SAVED_BYTES_KEY, String(next));
  } catch {
    // Ignore storage errors
  }
  notifyListeners();
  return next;
}

function resetBandwidthSaved(): void {
  try {
    window.localStorage.removeItem(PREF_CACHE_SAVED_BYTES_KEY);
  } catch {
    // Ignore storage errors
  }
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        const tx = request.transaction!;

        let store: IDBObjectStore;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          store = db.createObjectStore(STORE_NAME, { keyPath: 'trackId' });
        } else {
          store = tx.objectStore(STORE_NAME);
        }
        if (!store.indexNames.contains(INDEX_LAST_ACCESSED)) {
          store.createIndex(INDEX_LAST_ACCESSED, 'lastAccessedAt', { unique: false });
        }

        let artworkStore: IDBObjectStore;
        if (!db.objectStoreNames.contains(ARTWORK_STORE_NAME)) {
          artworkStore = db.createObjectStore(ARTWORK_STORE_NAME, { keyPath: 'trackId' });
        } else {
          artworkStore = tx.objectStore(ARTWORK_STORE_NAME);
        }
        if (!artworkStore.indexNames.contains(ARTWORK_INDEX_CACHED_AT)) {
          artworkStore.createIndex(ARTWORK_INDEX_CACHED_AT, 'cachedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(OFFLINE_META_STORE_NAME)) {
          db.createObjectStore(OFFLINE_META_STORE_NAME, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

async function listEntriesByLru(
  db: IDBDatabase
): Promise<Array<{ trackId: string; sizeBytes: number; lastAccessedAt: number }>> {
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index(INDEX_LAST_ACCESSED);
  const entries: Array<{ trackId: string; sizeBytes: number; lastAccessedAt: number }> = [];

  await new Promise<void>((resolve, reject) => {
    const cursorReq = index.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      const val = cursor.value as CachedTrackRecord;
      entries.push({
        trackId: val.trackId,
        sizeBytes: typeof val.sizeBytes === 'number' ? val.sizeBytes : val.blob?.size ?? 0,
        lastAccessedAt: typeof val.lastAccessedAt === 'number' ? val.lastAccessedAt : 0,
      });
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error ?? new Error('Cursor failed'));
  });

  return entries;
}

async function evictEntriesToBudget(
  db: IDBDatabase,
  maxBytes: number,
  excludeTrackId?: string,
  extraBytesNeeded = 0
): Promise<void> {
  if (maxBytes <= 0) return;

  const entries = await listEntriesByLru(db);
  let totalBytes = entries.reduce((sum, item) => sum + item.sizeBytes, 0);

  const existing = excludeTrackId ? entries.find((e) => e.trackId === excludeTrackId) : undefined;
  const projectedTotal = totalBytes - (existing?.sizeBytes ?? 0) + extraBytesNeeded;

  if (projectedTotal <= maxBytes) return;

  const toDelete: string[] = [];
  let remaining = projectedTotal;
  for (const entry of entries) {
    if (remaining <= maxBytes) break;
    if (entry.trackId === excludeTrackId) continue;
    toDelete.push(entry.trackId);
    remaining -= entry.sizeBytes;
  }

  if (toDelete.length === 0) return;

  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  for (const id of toDelete) {
    store.delete(id);
  }
  await txDone(tx);
}

export async function setAudioCacheMaxMb(mb: AudioCacheMaxMb): Promise<void> {
  try {
    window.localStorage.setItem(PREF_CACHE_MAX_MB_KEY, String(mb));
  } catch {
    // Ignore storage errors
  }
  if (mb > 0) {
    const db = await openCacheDb();
    if (db) {
      try {
        await evictEntriesToBudget(db, mb * 1024 * 1024);
      } catch {
        // Ignore eviction error
      }
    }
  }
  notifyListeners();
}

export async function getCachedTrackBlob(trackId: string): Promise<CachedAudioResult | null> {
  if (!trackId || trackId.startsWith('demo-')) return null;
  const db = await openCacheDb();
  if (!db) return null;

  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const record = (await idbRequest(store.get(trackId))) as CachedTrackRecord | undefined;
    if (!record || !(record.blob instanceof Blob) || record.blob.size === 0) {
      return null;
    }

    // Re-validate MIME strictly before allowing URL.createObjectURL(blob)
    const validMime =
      normalizeAllowedAudioMime(record.mimeType) ?? normalizeAllowedAudioMime(record.blob.type);
    if (!validMime) {
      return null;
    }

    const blob =
      record.blob.type.toLowerCase() === validMime
        ? record.blob
        : new Blob([record.blob], { type: validMime });

    // Touch lastAccessedAt asynchronously for accurate LRU ordering
    const touchEpoch = cacheEpoch;
    void (async () => {
      if (touchEpoch !== cacheEpoch) return;
      try {
        const writeTx = db.transaction(STORE_NAME, 'readwrite');
        const writeStore = writeTx.objectStore(STORE_NAME);
        const current = (await idbRequest(writeStore.get(trackId))) as CachedTrackRecord | undefined;
        if (current && touchEpoch === cacheEpoch) {
          current.lastAccessedAt = Date.now();
          writeStore.put(current);
          await txDone(writeTx);
        }
      } catch {
        // Non-blocking LRU timestamp update
      }
    })();

    return {
      blob,
      sizeBytes: record.sizeBytes || blob.size,
      mimeType: validMime,
    };
  } catch {
    return null;
  }
}

export async function listCachedTrackIds(): Promise<Set<string>> {
  const db = await openCacheDb();
  if (!db) return new Set();

  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const keys = await idbRequest(store.getAllKeys());
    const result = new Set<string>();
    for (const key of keys) {
      if (typeof key === 'string') {
        result.add(key);
      }
    }
    return result;
  } catch {
    return new Set();
  }
}

export async function getAudioCacheStats(): Promise<AudioCacheStats> {
  const maxBytes = getAudioCacheMaxBytes();
  const enabled = isAudioCacheEnabled();
  const savedBytes = getBandwidthSavedBytes();

  const db = await openCacheDb();
  if (!db) {
    return { count: 0, totalBytes: 0, maxBytes, enabled, savedBytes };
  }

  try {
    const entries = await listEntriesByLru(db);
    const totalBytes = entries.reduce((sum, item) => sum + item.sizeBytes, 0);
    return {
      count: entries.length,
      totalBytes,
      maxBytes,
      enabled,
      savedBytes,
    };
  } catch {
    return { count: 0, totalBytes: 0, maxBytes, enabled, savedBytes };
  }
}

export async function putCachedTrackBlob(
  trackId: string,
  blob: Blob,
  mimeType: string
): Promise<boolean> {
  if (!trackId || trackId.startsWith('demo-')) return false;
  const validMime = normalizeAllowedAudioMime(mimeType) ?? normalizeAllowedAudioMime(blob.type);
  if (!validMime) return false;

  const sizeBytes = blob.size;
  const maxBytes = getAudioCacheMaxBytes();
  const isUnlimited = maxBytes === 0;
  if (sizeBytes <= 0 || sizeBytes > MAX_SINGLE_TRACK_CACHE_BYTES || (!isUnlimited && sizeBytes > maxBytes)) {
    return false;
  }

  const db = await openCacheDb();
  if (!db) return false;

  const writeEpoch = cacheEpoch;
  const safeBlob =
    blob.type.toLowerCase() === validMime ? blob : new Blob([blob], { type: validMime });

  const attemptWrite = async (): Promise<boolean> => {
    if (writeEpoch !== cacheEpoch) return false;
    const now = Date.now();
    const record: CachedTrackRecord = {
      trackId,
      blob: safeBlob,
      sizeBytes,
      mimeType: validMime,
      cachedAt: now,
      lastAccessedAt: now,
    };
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    await txDone(tx);
    return true;
  };

  try {
    if (!isUnlimited) {
      await evictEntriesToBudget(db, maxBytes, trackId, sizeBytes);
    }
    if (writeEpoch !== cacheEpoch) return false;
    const ok = await attemptWrite();
    if (ok) {
      notifyListeners();
      void extractAndStoreEmbeddedArtwork(trackId, safeBlob, writeEpoch);
    }
    return ok;
  } catch (err) {
    const isQuotaError =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');

    if (isQuotaError && writeEpoch === cacheEpoch) {
      try {
        // Evict aggressively (half configured limit, or free 25% of current usage when unlimited) and retry once
        let fallbackBudget = Math.floor(maxBytes / 2);
        if (isUnlimited) {
          const entries = await listEntriesByLru(db);
          const currentTotal = entries.reduce((sum, item) => sum + item.sizeBytes, 0);
          fallbackBudget = Math.max(sizeBytes, Math.floor(currentTotal * 0.75) - sizeBytes);
        }
        await evictEntriesToBudget(db, fallbackBudget, trackId, sizeBytes);
        if (writeEpoch !== cacheEpoch) return false;
        const ok = await attemptWrite();
        if (ok) {
          notifyListeners();
          void extractAndStoreEmbeddedArtwork(trackId, safeBlob, writeEpoch);
        }
        return ok;
      } catch {
        return false;
      }
    }
    return false;
  }
}

async function downloadTrackChunks(
  track: Track,
  signal: AbortSignal,
  startEpoch: number
): Promise<CachedAudioResult | null> {
  if (
    track.isDemo ||
    track.id.startsWith('demo-') ||
    !isSafeStreamUrl(track.streamUrl) ||
    track.streamUrl.startsWith('blob:')
  ) {
    return null;
  }

  if (track.sizeBytes > MAX_SINGLE_TRACK_CACHE_BYTES) {
    return null;
  }

  const chunks: ArrayBuffer[] = [];
  let offset = 0;
  let totalExpected: number | null = null;
  let accumulatedBytes = 0;
  let resolvedMime: string | null = normalizeAllowedAudioMime(track.mimeType);

  for (let chunkIndex = 0; chunkIndex < MAX_CHUNK_REQUESTS; chunkIndex += 1) {
    if (signal.aborted || startEpoch !== cacheEpoch) {
      return null;
    }

    let res: Response;
    try {
      res = await fetch(track.streamUrl, {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Range: `bytes=${offset}-`,
        },
        signal,
      });
    } catch {
      return null;
    }

    if (res.status === 401) {
      try {
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          const data = (await res.json()) as { error?: { code?: string } };
          if (data?.error?.code === 'OWNER_AUTH_REQUIRED') {
            triggerOwnerAuthRequired();
          }
        }
      } catch {
        // Ignore parse error
      }
      return null;
    }

    const headerCt = res.headers.get('content-type') ?? '';
    const cleanedCt = headerCt.split(';')[0].trim().toLowerCase();
    const headerMime = normalizeAllowedAudioMime(cleanedCt);
    if (headerMime) {
      resolvedMime = headerMime;
    } else if (cleanedCt !== 'application/octet-stream' && cleanedCt !== '') {
      void res.body?.cancel().catch(() => undefined);
      return null;
    }

    if (!resolvedMime) {
      void res.body?.cancel().catch(() => undefined);
      return null;
    }

    if (res.status === 200) {
      // Never concatenate a full 200 response onto previously collected 206 chunks
      if (offset > 0) {
        void res.body?.cancel().catch(() => undefined);
        return null;
      }
      const contentLengthHeader = res.headers.get('content-length');
      let declaredSize: number | null = null;
      if (contentLengthHeader) {
        const parsedSize = Number.parseInt(contentLengthHeader.trim(), 10);
        if (Number.isFinite(parsedSize) && parsedSize >= 0) {
          declaredSize = parsedSize;
          if (declaredSize > MAX_SINGLE_TRACK_CACHE_BYTES) {
            void res.body?.cancel().catch(() => undefined);
            return null;
          }
        }
      }
      let buf: ArrayBuffer;
      try {
        buf = await res.arrayBuffer();
      } catch {
        return null;
      }
      if (
        buf.byteLength === 0 ||
        buf.byteLength > MAX_SINGLE_TRACK_CACHE_BYTES ||
        (declaredSize !== null && buf.byteLength !== declaredSize)
      ) {
        return null;
      }
      chunks.push(buf);
      accumulatedBytes = buf.byteLength;
      break;
    }

    if (res.status === 206) {
      const contentRange = res.headers.get('content-range') ?? '';
      const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(contentRange.trim());
      if (!match) {
        void res.body?.cancel().catch(() => undefined);
        return null;
      }
      const rangeStart = Number.parseInt(match[1], 10);
      const rangeEnd = Number.parseInt(match[2], 10);
      const rangeTotal = Number.parseInt(match[3], 10);

      if (
        !Number.isFinite(rangeStart) ||
        !Number.isFinite(rangeEnd) ||
        !Number.isFinite(rangeTotal) ||
        rangeStart !== offset ||
        rangeEnd < rangeStart ||
        rangeTotal <= 0 ||
        rangeTotal > MAX_SINGLE_TRACK_CACHE_BYTES
      ) {
        void res.body?.cancel().catch(() => undefined);
        return null;
      }

      const expectedChunkLength = rangeEnd - rangeStart + 1;
      if (totalExpected === null) {
        totalExpected = rangeTotal;
      }

      let buf: ArrayBuffer;
      try {
        buf = await res.arrayBuffer();
      } catch {
        return null;
      }

      if (
        buf.byteLength !== expectedChunkLength ||
        accumulatedBytes + buf.byteLength > MAX_SINGLE_TRACK_CACHE_BYTES
      ) {
        return null;
      }

      chunks.push(buf);
      accumulatedBytes += buf.byteLength;
      offset = rangeEnd + 1;

      if (offset >= rangeTotal) {
        break;
      }
      continue;
    }

    void res.body?.cancel().catch(() => undefined);
    return null;
  }

  if (signal.aborted || startEpoch !== cacheEpoch || chunks.length === 0 || !resolvedMime) {
    return null;
  }

  // If 206 loop terminated early before receiving the full track (e.g. > MAX_CHUNK_REQUESTS), discard
  if (totalExpected !== null && offset < totalExpected) {
    return null;
  }

  const blob = new Blob(chunks, { type: resolvedMime });
  if (blob.size === 0 || blob.size > MAX_SINGLE_TRACK_CACHE_BYTES) {
    return null;
  }

  if (isAudioCacheEnabled() && startEpoch === cacheEpoch) {
    await putCachedTrackBlob(track.id, blob, resolvedMime);
  }

  return {
    blob,
    sizeBytes: blob.size,
    mimeType: resolvedMime,
  };
}

export function fetchAndCacheTrack(
  track: Track,
  signal?: AbortSignal
): Promise<CachedAudioResult | null> {
  if (signal?.aborted) {
    return Promise.resolve(null);
  }

  let entry = inFlightDownloads.get(track.id);
  if (!entry) {
    const controller = new AbortController();
    const startEpoch = cacheEpoch;
    const promise = downloadTrackChunks(track, controller.signal, startEpoch).finally(() => {
      if (inFlightDownloads.get(track.id)?.controller === controller) {
        inFlightDownloads.delete(track.id);
      }
    });
    entry = { promise, controller, subscribers: 0 };
    inFlightDownloads.set(track.id, entry);
  }

  entry.subscribers += 1;
  const activeEntry = entry;

  if (!signal) {
    return activeEntry.promise.finally(() => {
      activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
    });
  }

  return new Promise<CachedAudioResult | null>((resolve) => {
    let settled = false;

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
      if (activeEntry.subscribers === 0) {
        activeEntry.controller.abort();
      }
      resolve(null);
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    void activeEntry.promise
      .then((result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
        resolve(result);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
        resolve(null);
      });
  });
}

export function isSafeServerArtworkUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith('/api/artwork/');
}

function setCachedArtworkObjectUrl(trackId: string, blob: Blob, mimeType: SafeArtworkMime): string {
  const existing = artworkObjectUrls.get(trackId);
  if (existing) {
    URL.revokeObjectURL(existing);
  }
  const safeBlob = blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
  const nextUrl = URL.createObjectURL(safeBlob);
  artworkObjectUrls.set(trackId, nextUrl);
  return nextUrl;
}

async function trimArtworkStore(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(ARTWORK_STORE_NAME, 'readwrite');
  const store = tx.objectStore(ARTWORK_STORE_NAME);
  const count = await idbRequest(store.count());
  if (count <= MAX_CACHED_ARTWORKS) return;

  const toDeleteCount = count - MAX_CACHED_ARTWORKS;
  const index = store.index(ARTWORK_INDEX_CACHED_AT);
  let deleted = 0;

  await new Promise<void>((resolve, reject) => {
    const cursorReq = index.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || deleted >= toDeleteCount) {
        resolve();
        return;
      }
      const key = cursor.primaryKey;
      cursor.delete();
      if (typeof key === 'string') {
        knownArtworkIds?.delete(key);
        const oldUrl = artworkObjectUrls.get(key);
        if (oldUrl) {
          URL.revokeObjectURL(oldUrl);
          artworkObjectUrls.delete(key);
        }
        notifyArtworkTrackListeners(key);
      }
      deleted += 1;
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error ?? new Error('Artwork trim failed'));
  });

  await txDone(tx);
}

async function putCachedArtworkBlob(
  trackId: string,
  blob: Blob,
  mimeType: SafeArtworkMime,
  writeEpoch: number
): Promise<string | null> {
  if (writeEpoch !== cacheEpoch || !ALLOWED_ARTWORK_MIMES.has(mimeType)) {
    return null;
  }

  const safeBlob = blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
  const objectUrl = setCachedArtworkObjectUrl(trackId, safeBlob, mimeType);
  knownArtworkIds?.add(trackId);
  missingServerArtworkIds.delete(trackId);

  const db = await openCacheDb();
  if (db && writeEpoch === cacheEpoch) {
    try {
      const record: CachedArtworkRecord = {
        trackId,
        blob: safeBlob,
        mimeType,
        cachedAt: Date.now(),
      };
      const tx = db.transaction(ARTWORK_STORE_NAME, 'readwrite');
      tx.objectStore(ARTWORK_STORE_NAME).put(record);
      await txDone(tx);
      if (writeEpoch === cacheEpoch) {
        await trimArtworkStore(db);
      }
    } catch {
      // Non-fatal if IndexedDB quota is tight; in-memory objectUrl still works
    }
  }

  if (writeEpoch === cacheEpoch) {
    notifyArtworkTrackListeners(trackId);
    notifyListeners();
    return objectUrl;
  }

  return null;
}

async function extractAndStoreEmbeddedArtwork(
  trackId: string,
  audioBlob: Blob,
  writeEpoch: number
): Promise<void> {
  if (writeEpoch !== cacheEpoch || !trackId || trackId.startsWith('demo-')) return;
  try {
    const headerBuf = await audioBlob.slice(0, EMBEDDED_ARTWORK_SCAN_BYTES).arrayBuffer();
    if (writeEpoch !== cacheEpoch) return;
    const extracted = extractEmbeddedArtwork(headerBuf);
    if (!extracted || writeEpoch !== cacheEpoch) return;
    await putCachedArtworkBlob(trackId, extracted.blob, extracted.mimeType, writeEpoch);
  } catch {
    // Non-blocking best-effort embedded artwork extraction
  }
}

export async function getCachedArtworkBlob(
  trackId: string
): Promise<{ blob: Blob; mimeType: SafeArtworkMime } | null> {
  if (!trackId || trackId.startsWith('demo-')) return null;
  const db = await openCacheDb();
  if (!db) return null;

  try {
    const tx = db.transaction(ARTWORK_STORE_NAME, 'readonly');
    const record = (await idbRequest(
      tx.objectStore(ARTWORK_STORE_NAME).get(trackId)
    )) as CachedArtworkRecord | undefined;
    if (!record || !(record.blob instanceof Blob) || record.blob.size === 0) {
      return null;
    }
    const mime = record.mimeType;
    if (!ALLOWED_ARTWORK_MIMES.has(mime)) return null;
    const safeBlob = record.blob.type === mime ? record.blob : new Blob([record.blob], { type: mime });
    return { blob: safeBlob, mimeType: mime };
  } catch {
    return null;
  }
}

export async function getCachedArtworkUrl(trackId: string): Promise<string | null> {
  if (!trackId || trackId.startsWith('demo-')) return null;

  const existing = artworkObjectUrls.get(trackId);
  if (existing) return existing;

  const readEpoch = cacheEpoch;
  const cached = await getCachedArtworkBlob(trackId);
  if (!cached || readEpoch !== cacheEpoch) return null;

  const alreadyCreated = artworkObjectUrls.get(trackId);
  if (alreadyCreated) return alreadyCreated;

  return setCachedArtworkObjectUrl(trackId, cached.blob, cached.mimeType);
}

export function fetchAndCacheServerArtwork(trackId: string): Promise<string | null> {
  if (!trackId || trackId.startsWith('demo-') || missingServerArtworkIds.has(trackId)) {
    return Promise.resolve(null);
  }

  const existingUrl = artworkObjectUrls.get(trackId);
  if (existingUrl) {
    return Promise.resolve(existingUrl);
  }

  const pending = inFlightArtworkFetches.get(trackId);
  if (pending) return pending.promise;

  const startEpoch = cacheEpoch;
  const controller = new AbortController();
  const promise = (async (): Promise<string | null> => {
    try {
      const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/artwork`, {
        method: 'GET',
        credentials: 'same-origin',
        signal: controller.signal,
      });

      if (startEpoch !== cacheEpoch || controller.signal.aborted) return null;

      if (res.status === 401) {
        try {
          const ct = res.headers.get('content-type') ?? '';
          if (ct.includes('application/json')) {
            const data = (await res.json()) as { error?: { code?: string } };
            if (data?.error?.code === 'OWNER_AUTH_REQUIRED') {
              triggerOwnerAuthRequired();
            }
          }
        } catch {
          // Ignore parse error
        }
        return null;
      }

      if (res.status === 404 || res.status === 204) {
        missingServerArtworkIds.add(trackId);
        return null;
      }

      if (!res.ok) return null;

      const buf = await res.arrayBuffer();
      if (startEpoch !== cacheEpoch || controller.signal.aborted) return null;

      const validated = validateArtworkBytes(new Uint8Array(buf));
      if (!validated) {
        missingServerArtworkIds.add(trackId);
        return null;
      }

      return await putCachedArtworkBlob(trackId, validated.blob, validated.mimeType, startEpoch);
    } catch {
      return null;
    } finally {
      if (inFlightArtworkFetches.get(trackId)?.controller === controller) {
        inFlightArtworkFetches.delete(trackId);
      }
    }
  })();

  inFlightArtworkFetches.set(trackId, { promise, controller });
  return promise;
}

export function useTrackArtworkUrl(
  track: Track | null | undefined,
  options?: { fetchFromServer?: boolean }
): string | null {
  const trackId = track?.id ?? null;
  const isDemo = Boolean(track?.isDemo || (trackId && trackId.startsWith('demo-')));
  const serverFolderArtworkUrl = isSafeServerArtworkUrl(track?.artworkUrl)
    ? track.artworkUrl
    : null;
  const fetchFromServer = Boolean(options?.fetchFromServer);

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!trackId || isDemo) return null;
    return artworkObjectUrls.get(trackId) ?? serverFolderArtworkUrl ?? null;
  });

  useEffect(() => {
    if (!trackId || isDemo) {
      setResolvedUrl(null);
      return;
    }

    let cancelled = false;

    const resolveArtwork = async () => {
      // 1. Synchronous in-memory artwork hit
      const memUrl = artworkObjectUrls.get(trackId);
      if (memUrl) {
        setResolvedUrl(memUrl);
        return;
      }

      // 2. Skip IndexedDB read completely if this track has no cached artwork key
      const knownIds = await ensureKnownArtworkIds();
      if (cancelled) return;

      if (knownIds.has(trackId)) {
        const localUrl = await getCachedArtworkUrl(trackId);
        if (cancelled) return;
        if (localUrl) {
          setResolvedUrl(localUrl);
          return;
        }
      }

      // 3. Drive folder cover URL already discovered during sync
      if (serverFolderArtworkUrl) {
        setResolvedUrl(serverFolderArtworkUrl);
        return;
      }

      setResolvedUrl(null);

      // 4. Optional on-demand single-track server artwork extraction (active track / Now Playing only)
      if (fetchFromServer && !missingServerArtworkIds.has(trackId)) {
        const fetchedUrl = await fetchAndCacheServerArtwork(trackId);
        if (!cancelled && fetchedUrl) {
          setResolvedUrl(fetchedUrl);
        }
      }
    };

    void resolveArtwork();

    // Subscribe ONLY to updates for this specific trackId (and global clearAudioCache wipes)
    const unsubscribe = subscribeTrackArtwork(trackId, () => {
      void resolveArtwork();
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [trackId, isDemo, serverFolderArtworkUrl, fetchFromServer]);

  return resolvedUrl;
}

export async function saveOfflineLibrarySnapshot(
  snapshot: OfflineLibrarySnapshot
): Promise<void> {
  const db = await openCacheDb();
  if (!db || !db.objectStoreNames.contains(OFFLINE_META_STORE_NAME)) return;

  const writeEpoch = cacheEpoch;
  try {
    // Strip any demo tracks so only real library metadata is stored (zero secrets/tokens)
    const cleanTracks = snapshot.tracks.filter((t) => !t.isDemo && !t.id.startsWith('demo-'));
    const cleanPlaylists = snapshot.playlists.filter((p) => !p.id.startsWith('demo-'));

    const existing = await loadOfflineLibrarySnapshot();
    if (writeEpoch !== cacheEpoch) return;

    const mergedDetails: Record<string, PlaylistDetail> = {
      ...(existing?.playlistDetails ?? {}),
      ...(snapshot.playlistDetails ?? {}),
    };

    const record: OfflineSnapshotRecord = {
      key: OFFLINE_SNAPSHOT_KEY,
      username: snapshot.username ?? existing?.username ?? null,
      tracks: cleanTracks,
      playlists: cleanPlaylists,
      playlistDetails: mergedDetails,
      savedAt: snapshot.savedAt || Date.now(),
    };

    const tx = db.transaction(OFFLINE_META_STORE_NAME, 'readwrite');
    tx.objectStore(OFFLINE_META_STORE_NAME).put(record);
    await txDone(tx);
  } catch {
    // Non-blocking snapshot persistence
  }
}

export async function saveOfflinePlaylistDetail(detail: PlaylistDetail): Promise<void> {
  if (!detail?.id || detail.id.startsWith('demo-')) return;
  const db = await openCacheDb();
  if (!db || !db.objectStoreNames.contains(OFFLINE_META_STORE_NAME)) return;

  const writeEpoch = cacheEpoch;
  try {
    const existing = await loadOfflineLibrarySnapshot();
    if (writeEpoch !== cacheEpoch) return;

    const record: OfflineSnapshotRecord = {
      key: OFFLINE_SNAPSHOT_KEY,
      username: existing?.username ?? null,
      tracks: existing?.tracks ?? [],
      playlists: existing?.playlists ?? [],
      playlistDetails: {
        ...(existing?.playlistDetails ?? {}),
        [detail.id]: detail,
      },
      savedAt: existing?.savedAt ?? Date.now(),
    };

    const tx = db.transaction(OFFLINE_META_STORE_NAME, 'readwrite');
    tx.objectStore(OFFLINE_META_STORE_NAME).put(record);
    await txDone(tx);
  } catch {
    // Non-blocking
  }
}

export async function loadOfflineLibrarySnapshot(): Promise<OfflineLibrarySnapshot | null> {
  const db = await openCacheDb();
  if (!db || !db.objectStoreNames.contains(OFFLINE_META_STORE_NAME)) return null;

  try {
    const tx = db.transaction(OFFLINE_META_STORE_NAME, 'readonly');
    const record = (await idbRequest(
      tx.objectStore(OFFLINE_META_STORE_NAME).get(OFFLINE_SNAPSHOT_KEY)
    )) as OfflineSnapshotRecord | undefined;
    if (!record || !Array.isArray(record.tracks) || !Array.isArray(record.playlists)) {
      return null;
    }
    return {
      username: typeof record.username === 'string' ? record.username : null,
      tracks: record.tracks,
      playlists: record.playlists,
      playlistDetails:
        record.playlistDetails && typeof record.playlistDetails === 'object'
          ? record.playlistDetails
          : undefined,
      savedAt: typeof record.savedAt === 'number' ? record.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export async function hasOfflineCacheData(): Promise<boolean> {
  const db = await openCacheDb();
  if (!db) return false;

  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const trackCount = await idbRequest(tx.objectStore(STORE_NAME).count());
    if (trackCount > 0) return true;
  } catch {
    // Check snapshot fallback
  }

  const snapshot = await loadOfflineLibrarySnapshot();
  return snapshot !== null;
}

export async function cacheMultipleTracks(
  tracks: Track[],
  onProgress?: (done: number, total: number, skipped: number) => void,
  signal?: AbortSignal
): Promise<{ cached: number; skipped: number; failed: number; budgetReached: boolean }> {
  const [cachedIds, currentStats] = await Promise.all([listCachedTrackIds(), getAudioCacheStats()]);
  const maxBytes = currentStats.maxBytes; // 0 === Unlimited
  let runningTotalBytes = currentStats.totalBytes;

  const total = tracks.length;
  let cached = 0;
  let skipped = 0;
  let failed = 0;
  let done = 0;
  let budgetReached = false;

  // Ensure cache is enabled if user explicitly requests offline download
  if (!isAudioCacheEnabled()) {
    setAudioCacheEnabled(true);
  }

  const startEpoch = cacheEpoch;

  for (const track of tracks) {
    if (signal?.aborted || startEpoch !== cacheEpoch) {
      break;
    }

    const isEligible =
      !track.isDemo &&
      !track.id.startsWith('demo-') &&
      !track.streamUrl.startsWith('blob:') &&
      (track.sizeBytes === 0 || track.sizeBytes <= MAX_SINGLE_TRACK_CACHE_BYTES);

    if (!isEligible || cachedIds.has(track.id)) {
      skipped += 1;
      done += 1;
      onProgress?.(done, total, skipped);
      continue;
    }

    // Respect configured cache budget (avoid thrashing LRU & wasting hosting bandwidth)
    if (maxBytes > 0) {
      const nextTrackSize = track.sizeBytes > 0 ? track.sizeBytes : 0;
      if (runningTotalBytes >= maxBytes || (nextTrackSize > 0 && runningTotalBytes + nextTrackSize > maxBytes)) {
        budgetReached = true;
        break;
      }
    }

    const res = await fetchAndCacheTrack(track, signal);
    if (signal?.aborted || startEpoch !== cacheEpoch) {
      break;
    }

    if (res) {
      cached += 1;
      cachedIds.add(track.id);
      runningTotalBytes += res.sizeBytes;
    } else {
      failed += 1;
    }
    done += 1;
    onProgress?.(done, total, skipped);
  }

  return { cached, skipped, failed, budgetReached };
}

export async function removeCachedTrack(trackId: string): Promise<boolean> {
  const db = await openCacheDb();
  if (!db) return false;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(trackId);
    await txDone(tx);
    notifyListeners();
    return true;
  } catch {
    return false;
  }
}

export async function clearAudioCache(options?: {
  clearOfflineSnapshot?: boolean;
}): Promise<void> {
  const clearOfflineSnapshot = options?.clearOfflineSnapshot ?? true;
  cacheEpoch += 1;

  // Immediately abort any in-flight audio & artwork downloads so no stale blob can be written post-logout
  for (const entry of inFlightDownloads.values()) {
    entry.controller.abort();
  }
  inFlightDownloads.clear();

  for (const entry of inFlightArtworkFetches.values()) {
    entry.controller.abort();
  }
  inFlightArtworkFetches.clear();

  // Revoke ALL artwork object URLs and reset known artwork/negative caches for strict privacy wipe
  for (const url of artworkObjectUrls.values()) {
    URL.revokeObjectURL(url);
  }
  artworkObjectUrls.clear();
  missingServerArtworkIds.clear();
  knownArtworkIds = new Set();
  knownArtworkIdsPromise = null;

  resetBandwidthSaved();

  const db = await openCacheDb();
  if (db) {
    try {
      const storeNames: string[] = [STORE_NAME];
      if (db.objectStoreNames.contains(ARTWORK_STORE_NAME)) {
        storeNames.push(ARTWORK_STORE_NAME);
      }
      if (clearOfflineSnapshot && db.objectStoreNames.contains(OFFLINE_META_STORE_NAME)) {
        storeNames.push(OFFLINE_META_STORE_NAME);
      }
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      if (db.objectStoreNames.contains(ARTWORK_STORE_NAME)) {
        tx.objectStore(ARTWORK_STORE_NAME).clear();
      }
      if (clearOfflineSnapshot && db.objectStoreNames.contains(OFFLINE_META_STORE_NAME)) {
        tx.objectStore(OFFLINE_META_STORE_NAME).clear();
      }
      await txDone(tx);
    } catch {
      // Ignore clear error
    }
  }

  notifyAllArtworkListeners();
  notifyListeners();
}
