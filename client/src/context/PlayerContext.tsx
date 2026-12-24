import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, triggerOwnerAuthRequired } from '../api/client';
import type { RepeatMode, Track } from '../types/api';
import { getMediaSessionArtworkDataUrl } from '../utils/artwork';
import {
  fetchAndCacheTrack,
  getAudioCacheEpoch,
  getCachedArtworkBlob,
  getCachedTrackBlob,
  isAudioCacheEnabled,
  isSafeServerArtworkUrl,
  isTrackDownloadInFlight,
  listCachedTrackIds,
  MAX_SINGLE_TRACK_CACHE_BYTES,
  recordBandwidthSaved,
  subscribeAudioCache,
  type CachedAudioResult,
} from '../utils/audioCache';
import { isSafeStreamUrl } from '../utils/format';
import { useLibrary } from './LibraryContext';
import { useOwnerAuth } from './OwnerAuthContext';

const PREF_VOLUME_KEY = 'bm_ui_volume';
const PREF_SHUFFLE_KEY = 'bm_ui_shuffle';
const PREF_REPEAT_KEY = 'bm_ui_repeat';
export const PLAYBACK_STATE_STORAGE_KEY = 'bm_ui_playback_state';

const MAX_PERSISTED_QUEUE_IDS = 200;
const PERSIST_THROTTLE_MS = 5000;
const PRELOAD_WINDOW_SECONDS = 20;

type AudioSlot = 'A' | 'B';

interface PersistedPlaybackState {
  queueIds: string[];
  currentTrackId: string;
  currentTime: number;
  updatedAt: number;
}

function readStoredVolume(): number {
  try {
    const raw = window.localStorage.getItem(PREF_VOLUME_KEY);
    if (raw === null) return 0.82;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0.82;
  } catch {
    return 0.82;
  }
}

function readStoredShuffle(): boolean {
  try {
    return window.localStorage.getItem(PREF_SHUFFLE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readStoredRepeat(): RepeatMode {
  try {
    const raw = window.localStorage.getItem(PREF_REPEAT_KEY);
    if (raw === 'off' || raw === 'all' || raw === 'one') return raw;
    return 'off';
  } catch {
    return 'off';
  }
}

function readPersistedPlaybackState(): PersistedPlaybackState | null {
  try {
    const raw = window.localStorage.getItem(PLAYBACK_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPlaybackState>;
    if (
      !parsed ||
      !Array.isArray(parsed.queueIds) ||
      typeof parsed.currentTrackId !== 'string' ||
      !parsed.currentTrackId ||
      parsed.currentTrackId.startsWith('demo-')
    ) {
      return null;
    }
    const queueIds = parsed.queueIds
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && !id.startsWith('demo-'))
      .slice(0, MAX_PERSISTED_QUEUE_IDS);
    if (queueIds.length === 0) return null;
    const currentTime =
      typeof parsed.currentTime === 'number' && Number.isFinite(parsed.currentTime) && parsed.currentTime >= 0
        ? parsed.currentTime
        : 0;
    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : Date.now();
    return {
      queueIds,
      currentTrackId: parsed.currentTrackId,
      currentTime,
      updatedAt,
    };
  } catch {
    return null;
  }
}

function writePersistedPlaybackState(state: PersistedPlaybackState): void {
  try {
    window.localStorage.setItem(PLAYBACK_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function clearPersistedPlaybackState(): void {
  try {
    window.localStorage.removeItem(PLAYBACK_STATE_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function syncMediaSessionPosition(audio: HTMLAudioElement | null): void {
  if (!audio || !('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') {
    return;
  }
  const duration = audio.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  const position = Math.min(Math.max(0, audio.currentTime || 0), duration);
  const playbackRate = Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate,
      position,
    });
  } catch {
    // Some browsers throw if metadata/position state is temporarily unsupported
  }
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve(typeof reader.result === 'string' ? reader.result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

interface PlayerContextValue {
  currentTrack: Track | null;
  queue: Track[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  queueOpen: boolean;
  audioError: string | null;
  cachedTrackIds: Set<string>;
  isCurrentTrackCached: boolean;
  userPlayTrigger: number;
  playTrack: (track: Track, contextList?: Track[]) => void;
  playList: (tracks: Track[], startIndex?: number, options?: { shuffle?: boolean }) => void;
  addToQueue: (track: Track) => void;
  playNextInQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  jumpToQueueIndex: (index: number) => void;
  clearQueue: () => void;
  togglePlay: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  seekTo: (seconds: number) => void;
  seekBy: (deltaSeconds: number) => void;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setQueueOpen: (open: boolean) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { tracks: libraryTracks, loading: libraryLoading, demoMode, recordTrackPlay, showToast } =
    useLibrary();
  const { offlineMode } = useOwnerAuth();
  const offlineModeRef = useRef<boolean>(offlineMode);
  offlineModeRef.current = offlineMode;

  // Dual A/B <audio> elements enable true near-gapless transitions + IndexedDB 1x-bandwidth pre-caching
  const audioARef = useRef<HTMLAudioElement | null>(null);
  const audioBRef = useRef<HTMLAudioElement | null>(null);
  const activeSlotRef = useRef<AudioSlot>('A');
  const slotBlobUrlsRef = useRef<{ A: string | null; B: string | null }>({ A: null, B: null });
  const preloadedTrackIdRef = useRef<string | null>(null);
  const standbyCacheHitBytesRef = useRef<number>(0);

  const loadAbortControllerRef = useRef<AbortController | null>(null);
  const preloadAbortControllerRef = useRef<AbortController | null>(null);

  const reportedPlayKeyRef = useRef<string | null>(null);
  const playSessionRef = useRef<number>(0);
  const pendingResumeTimeRef = useRef<number | null>(null);
  const hasHydratedPlaybackRef = useRef<boolean>(false);
  const lastPersistTimestampRef = useRef<number>(0);
  const checkingSessionExpiryRef = useRef<boolean>(false);

  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolumeState] = useState<number>(readStoredVolume);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [shuffle, setShuffle] = useState<boolean>(readStoredShuffle);
  const [repeat, setRepeat] = useState<RepeatMode>(readStoredRepeat);
  const [queueOpen, setQueueOpen] = useState<boolean>(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [cachedTrackIds, setCachedTrackIds] = useState<Set<string>>(() => new Set());
  const [playingFromLocalCache, setPlayingFromLocalCache] = useState<boolean>(false);
  const [userPlayTrigger, setUserPlayTrigger] = useState<number>(0);
  const [artworkRevision, setArtworkRevision] = useState<number>(0);

  // Sync cachedTrackIds from IndexedDB on mount and whenever cache/artwork mutates
  useEffect(() => {
    let active = true;
    const refreshIds = () => {
      setArtworkRevision((r) => r + 1);
      void listCachedTrackIds().then((ids) => {
        if (active) {
          setCachedTrackIds(ids);
        }
      });
    };
    refreshIds();
    const unsubscribe = subscribeAudioCache(refreshIds);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const rawCurrentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;

  // Keep currentTrack synced with latest metadata (e.g., isFavorite, playCount) from LibraryContext
  const currentTrack = useMemo<Track | null>(() => {
    if (!rawCurrentTrack) return null;
    const latest = libraryTracks.find((t) => t.id === rawCurrentTrack.id);
    return latest ?? rawCurrentTrack;
  }, [rawCurrentTrack, libraryTracks]);

  const isCurrentTrackCached = useMemo<boolean>(() => {
    if (!currentTrack || currentTrack.isDemo || currentTrack.id.startsWith('demo-')) {
      return false;
    }
    return playingFromLocalCache || cachedTrackIds.has(currentTrack.id);
  }, [currentTrack, playingFromLocalCache, cachedTrackIds]);

  const queueSynced = useMemo<Track[]>(() => {
    if (queue.length === 0) return queue;
    const byId = new Map(libraryTracks.map((t) => [t.id, t]));
    return queue.map((item) => byId.get(item.id) ?? item);
  }, [queue, libraryTracks]);

  // Synchronous refs to keep audio event listeners stable with zero stale closures
  const queueRef = useRef<Track[]>(queue);
  const currentIndexRef = useRef<number>(currentIndex);
  const activeTrackRef = useRef<Track | null>(currentTrack);
  const repeatRef = useRef<RepeatMode>(repeat);
  const shuffleRef = useRef<boolean>(shuffle);
  const demoModeRef = useRef<boolean>(demoMode);
  const volumeRef = useRef<number>(volume);
  const isMutedRef = useRef<boolean>(isMuted);
  const recordTrackPlayRef = useRef(recordTrackPlay);
  const playedShuffleIndicesRef = useRef<Set<number>>(new Set());

  queueRef.current = queueSynced;
  currentIndexRef.current = currentIndex;
  activeTrackRef.current = currentTrack;
  repeatRef.current = repeat;
  shuffleRef.current = shuffle;
  demoModeRef.current = demoMode;
  volumeRef.current = volume;
  isMutedRef.current = isMuted;
  recordTrackPlayRef.current = recordTrackPlay;

  const getSlotAudio = useCallback((slot: AudioSlot): HTMLAudioElement | null => {
    return slot === 'A' ? audioARef.current : audioBRef.current;
  }, []);

  const getActiveSlot = useCallback((): AudioSlot => activeSlotRef.current, []);

  const getStandbySlot = useCallback((): AudioSlot => {
    return activeSlotRef.current === 'A' ? 'B' : 'A';
  }, []);

  const getActiveAudio = useCallback((): HTMLAudioElement | null => {
    return getSlotAudio(activeSlotRef.current);
  }, [getSlotAudio]);

  const getStandbyAudio = useCallback((): HTMLAudioElement | null => {
    return getSlotAudio(activeSlotRef.current === 'A' ? 'B' : 'A');
  }, [getSlotAudio]);

  const revokeSlotBlobUrl = useCallback((slot: AudioSlot) => {
    const existing = slotBlobUrlsRef.current[slot];
    if (existing) {
      URL.revokeObjectURL(existing);
      slotBlobUrlsRef.current[slot] = null;
    }
  }, []);

  const setSlotAudioSource = useCallback(
    (slot: AudioSlot, url: string, isManagedBlobUrl: boolean) => {
      const audio = getSlotAudio(slot);
      if (!audio) {
        if (isManagedBlobUrl) {
          URL.revokeObjectURL(url);
        }
        return;
      }
      revokeSlotBlobUrl(slot);
      slotBlobUrlsRef.current[slot] = isManagedBlobUrl ? url : null;
      audio.src = url;
    },
    [getSlotAudio, revokeSlotBlobUrl]
  );

  const clearStandbyPreload = useCallback(() => {
    if (preloadAbortControllerRef.current) {
      preloadAbortControllerRef.current.abort();
      preloadAbortControllerRef.current = null;
    }
    preloadedTrackIdRef.current = null;
    standbyCacheHitBytesRef.current = 0;

    const standbySlot = getStandbySlot();
    const standby = getSlotAudio(standbySlot);
    if (standby) {
      standby.pause();
      standby.muted = true;
      standby.removeAttribute('src');
      standby.load();
    }
    revokeSlotBlobUrl(standbySlot);
  }, [getSlotAudio, getStandbySlot, revokeSlotBlobUrl]);

  const persistPlaybackSnapshot = useCallback(
    (force = false, explicitTime?: number) => {
      if (demoModeRef.current) return;
      const track = activeTrackRef.current;
      const currentQueue = queueRef.current;
      if (!track || track.isDemo || track.id.startsWith('demo-') || currentQueue.length === 0) {
        return;
      }
      const now = Date.now();
      if (!force && now - lastPersistTimestampRef.current < PERSIST_THROTTLE_MS) {
        return;
      }
      const realQueueIds = currentQueue
        .filter((item) => !item.isDemo && !item.id.startsWith('demo-'))
        .map((item) => item.id);
      if (realQueueIds.length === 0) return;

      let slicedIds = realQueueIds;
      if (realQueueIds.length > MAX_PERSISTED_QUEUE_IDS) {
        const currentPos = realQueueIds.indexOf(track.id);
        const windowStart =
          currentPos >= 0
            ? Math.max(0, Math.min(currentPos - 50, realQueueIds.length - MAX_PERSISTED_QUEUE_IDS))
            : 0;
        slicedIds = realQueueIds.slice(windowStart, windowStart + MAX_PERSISTED_QUEUE_IDS);
      }

      const activeAudio = getActiveAudio();
      const timeSeconds =
        explicitTime !== undefined
          ? explicitTime
          : activeAudio && Number.isFinite(activeAudio.currentTime)
            ? activeAudio.currentTime
            : 0;

      lastPersistTimestampRef.current = now;
      writePersistedPlaybackState({
        queueIds: slicedIds,
        currentTrackId: track.id,
        currentTime: Math.max(0, Math.floor(timeSeconds * 10) / 10),
        updatedAt: now,
      });
    },
    [getActiveAudio]
  );

  // Smart Near-Gapless Background Pre-Caching (IndexedDB 1x bandwidth when <= 25 MiB)
  const maybePreloadNextTrack = useCallback(
    (activeAudio: HTMLAudioElement) => {
      if (demoModeRef.current || repeatRef.current === 'one' || shuffleRef.current) return;
      const total = activeAudio.duration;
      if (!Number.isFinite(total) || total <= 0) return;
      const remaining = total - activeAudio.currentTime;
      if (remaining > PRELOAD_WINDOW_SECONDS || remaining < 0) return;

      const currentQueue = queueRef.current;
      const idx = currentIndexRef.current;
      if (currentQueue.length === 0 || idx < 0) return;

      let nextIdx = -1;
      if (idx + 1 < currentQueue.length) {
        nextIdx = idx + 1;
      } else if (repeatRef.current === 'all' && currentQueue.length > 1) {
        nextIdx = 0;
      }
      if (nextIdx < 0) return;

      const candidate = currentQueue[nextIdx];
      if (
        !candidate ||
        candidate.isDemo ||
        candidate.id.startsWith('demo-') ||
        !isSafeStreamUrl(candidate.streamUrl)
      ) {
        return;
      }
      if (preloadedTrackIdRef.current === candidate.id) return;

      const standbySlot = getStandbySlot();
      const standby = getSlotAudio(standbySlot);
      if (!standby) return;

      if (preloadAbortControllerRef.current) {
        preloadAbortControllerRef.current.abort();
      }
      const abortController = new AbortController();
      preloadAbortControllerRef.current = abortController;
      preloadedTrackIdRef.current = candidate.id;
      standbyCacheHitBytesRef.current = 0;

      const isDeviceOffline =
        offlineModeRef.current || (typeof navigator !== 'undefined' && navigator.onLine === false);

      const canCacheCandidate =
        isAudioCacheEnabled() &&
        (candidate.sizeBytes === 0 || candidate.sizeBytes <= MAX_SINGLE_TRACK_CACHE_BYTES);

      if (!canCacheCandidate) {
        if (isDeviceOffline) {
          preloadedTrackIdRef.current = null;
          return;
        }
        standby.pause();
        standby.muted = true;
        standby.preload = 'auto';
        setSlotAudioSource(standbySlot, candidate.streamUrl, false);
        standby.load();
        return;
      }

      const preloadSessionId = playSessionRef.current;

      void (async () => {
        const cached = await getCachedTrackBlob(candidate.id);
        if (abortController.signal.aborted || playSessionRef.current !== preloadSessionId) return;

        let blobResult = cached;
        let wasCacheHit = Boolean(cached);

        if (!blobResult) {
          if (offlineModeRef.current || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
            preloadedTrackIdRef.current = null;
            return;
          }
          blobResult = await fetchAndCacheTrack(candidate, abortController.signal);
          if (abortController.signal.aborted || playSessionRef.current !== preloadSessionId) return;
          wasCacheHit = false;
        }

        const targetStandbySlot = getStandbySlot();
        const targetStandby = getSlotAudio(targetStandbySlot);
        if (!targetStandby || preloadedTrackIdRef.current !== candidate.id) return;

        if (blobResult) {
          const blobUrl = URL.createObjectURL(blobResult.blob);
          standbyCacheHitBytesRef.current = wasCacheHit ? blobResult.sizeBytes : 0;
          targetStandby.pause();
          targetStandby.muted = true;
          targetStandby.preload = 'auto';
          setSlotAudioSource(targetStandbySlot, blobUrl, true);
          targetStandby.load();
        } else {
          // Track exceeded 25 MiB or cache unavailable: preload direct stream on standby
          standbyCacheHitBytesRef.current = 0;
          targetStandby.pause();
          targetStandby.muted = true;
          targetStandby.preload = 'auto';
          setSlotAudioSource(targetStandbySlot, candidate.streamUrl, false);
          targetStandby.load();
        }
      })();
    },
    [getSlotAudio, getStandbySlot, setSlotAudioSource]
  );

  const stopAudioElement = useCallback(() => {
    playSessionRef.current += 1;
    reportedPlayKeyRef.current = null;
    activeTrackRef.current = null;
    pendingResumeTimeRef.current = null;
    preloadedTrackIdRef.current = null;
    standbyCacheHitBytesRef.current = 0;

    if (loadAbortControllerRef.current) {
      loadAbortControllerRef.current.abort();
      loadAbortControllerRef.current = null;
    }
    if (preloadAbortControllerRef.current) {
      preloadAbortControllerRef.current.abort();
      preloadAbortControllerRef.current = null;
    }

    for (const slot of ['A', 'B'] as const) {
      const audio = getSlotAudio(slot);
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      revokeSlotBlobUrl(slot);
    }

    setPlayingFromLocalCache(false);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioError(null);
  }, [getSlotAudio, revokeSlotBlobUrl]);

  const loadAndPlay = useCallback(
    (track: Track) => {
      const currentActiveSlot = getActiveSlot();
      const currentActive = getSlotAudio(currentActiveSlot);
      const currentStandbySlot = getStandbySlot();
      const standby = getSlotAudio(currentStandbySlot);
      if (!currentActive) return;

      if (!isSafeStreamUrl(track.streamUrl)) {
        activeTrackRef.current = track;
        setAudioError('URL de reproducción bloqueada por política de seguridad.');
        setIsPlaying(false);
        setIsBuffering(false);
        return;
      }

      if (loadAbortControllerRef.current) {
        loadAbortControllerRef.current.abort();
        loadAbortControllerRef.current = null;
      }

      const sessionId = playSessionRef.current + 1;
      playSessionRef.current = sessionId;
      reportedPlayKeyRef.current = null;
      pendingResumeTimeRef.current = null;
      activeTrackRef.current = track;

      setAudioError(null);
      setCurrentTime(0);
      setDuration(track.durationMs ? track.durationMs / 1000 : 0);
      persistPlaybackSnapshot(true, 0);

      // 1. True near-gapless swap if the standby <audio> has already buffered this exact track
      const canUseStandby =
        standby !== null &&
        preloadedTrackIdRef.current === track.id &&
        standby.readyState >= 2 &&
        Boolean(standby.getAttribute('src'));

      if (canUseStandby && standby) {
        const standbyWasBlob = Boolean(slotBlobUrlsRef.current[currentStandbySlot]);
        const savedBytesOnHit = standbyCacheHitBytesRef.current;

        currentActive.pause();
        currentActive.muted = true;
        currentActive.removeAttribute('src');
        currentActive.load();
        revokeSlotBlobUrl(currentActiveSlot);

        activeSlotRef.current = currentStandbySlot;
        preloadedTrackIdRef.current = null;
        standbyCacheHitBytesRef.current = 0;

        if (savedBytesOnHit > 0) {
          recordBandwidthSaved(savedBytesOnHit);
        }

        standby.currentTime = 0;
        standby.volume = isMutedRef.current ? 0 : volumeRef.current;
        standby.muted = isMutedRef.current;
        if (Number.isFinite(standby.duration) && standby.duration > 0) {
          setDuration(standby.duration);
        }
        setPlayingFromLocalCache(standbyWasBlob);
        setIsBuffering(false);

        standby
          .play()
          .then(() => {
            if (playSessionRef.current !== sessionId) return;
            setIsPlaying(true);
            syncMediaSessionPosition(standby);
          })
          .catch((err: unknown) => {
            if (playSessionRef.current !== sessionId) return;
            if (err instanceof Error && err.name === 'AbortError') return;
            setIsPlaying(false);
            setIsBuffering(false);
          });
        return;
      }

      const isDeviceOffline =
        offlineModeRef.current || (typeof navigator !== 'undefined' && navigator.onLine === false);

      // 2. Determine cache eligibility BEFORE clearing standby preload so we can preserve an in-flight download
      const isRealTrack =
        !demoModeRef.current &&
        !track.isDemo &&
        !track.id.startsWith('demo-') &&
        !track.streamUrl.startsWith('blob:');

      const isEligibleForCache =
        isRealTrack &&
        (isDeviceOffline ||
          (isAudioCacheEnabled() &&
            (track.sizeBytes === 0 || track.sizeBytes <= MAX_SINGLE_TRACK_CACHE_BYTES)));

      let abortController: AbortController | null = null;
      let sharedDownloadPromise: Promise<CachedAudioResult | null> | null = null;
      const startEpoch = getAudioCacheEpoch();

      if (isEligibleForCache) {
        abortController = new AbortController();
        loadAbortControllerRef.current = abortController;

        // Preserve any in-flight background preload for this exact track (ref-count 1 -> 2 -> 1)
        if (
          !isDeviceOffline &&
          preloadedTrackIdRef.current === track.id &&
          isTrackDownloadInFlight(track.id)
        ) {
          sharedDownloadPromise = fetchAndCacheTrack(track, abortController.signal);
        }
      }

      clearStandbyPreload();

      const startElementPlayback = (url: string, isManagedBlob: boolean) => {
        if (playSessionRef.current !== sessionId) {
          if (isManagedBlob) URL.revokeObjectURL(url);
          return;
        }
        const slot = getActiveSlot();
        const target = getSlotAudio(slot);
        if (!target) {
          if (isManagedBlob) URL.revokeObjectURL(url);
          return;
        }
        setPlayingFromLocalCache(isManagedBlob);
        target.volume = isMutedRef.current ? 0 : volumeRef.current;
        target.muted = isMutedRef.current;
        setSlotAudioSource(slot, url, isManagedBlob);
        target.load();

        target
          .play()
          .then(() => {
            if (playSessionRef.current !== sessionId) return;
            setIsPlaying(true);
            syncMediaSessionPosition(target);
          })
          .catch((err: unknown) => {
            if (playSessionRef.current !== sessionId) return;
            if (err instanceof Error && err.name === 'AbortError') return;
            setIsPlaying(false);
            setIsBuffering(false);
          });
      };

      if (!isEligibleForCache || !abortController) {
        setIsBuffering(true);
        startElementPlayback(track.streamUrl, false);
        return;
      }

      // 3. Pause old audio immediately while checking IndexedDB / awaiting 1x chunked blob
      currentActive.pause();
      setIsPlaying(false);
      setIsBuffering(true);

      const activeAbortController = abortController;

      void (async () => {
        if (!sharedDownloadPromise) {
          // Check IndexedDB first (0 bytes on cache hit!)
          const cached = await getCachedTrackBlob(track.id);
          if (
            playSessionRef.current !== sessionId ||
            activeAbortController.signal.aborted ||
            getAudioCacheEpoch() !== startEpoch
          ) {
            return;
          }

          if (cached) {
            recordBandwidthSaved(cached.sizeBytes);
            const blobUrl = URL.createObjectURL(cached.blob);
            startElementPlayback(blobUrl, true);
            return;
          }

          // When offline and NOT cached in IndexedDB: show crisp message instead of hanging on /api/stream/
          if (
            offlineModeRef.current ||
            (typeof navigator !== 'undefined' && navigator.onLine === false)
          ) {
            const msg =
              'Esta canción no está guardada sin conexión. Activa internet o reproduce una canción marcada con el ícono verde.';
            setIsBuffering(false);
            setIsPlaying(false);
            setPlayingFromLocalCache(false);
            setAudioError(msg);
            showToast(msg, 'info');
            return;
          }
        }

        // Cache miss (or joined in-flight preload): download ONCE via 2 MiB Range chunks, store in IndexedDB, play from Blob
        const downloaded = await (sharedDownloadPromise ??
          fetchAndCacheTrack(track, activeAbortController.signal));

        if (
          playSessionRef.current !== sessionId ||
          activeAbortController.signal.aborted ||
          getAudioCacheEpoch() !== startEpoch
        ) {
          return;
        }

        if (downloaded) {
          const blobUrl = URL.createObjectURL(downloaded.blob);
          startElementPlayback(blobUrl, true);
        } else {
          // Graceful fallback (e.g. > 25 MiB actual size or unsupported MIME) -> direct stream
          startElementPlayback(track.streamUrl, false);
        }
      })();
    },
    [
      clearStandbyPreload,
      getActiveSlot,
      getSlotAudio,
      getStandbySlot,
      persistPlaybackSnapshot,
      revokeSlotBlobUrl,
      setSlotAudioSource,
      showToast,
    ]
  );

  const clearQueue = useCallback(() => {
    queueRef.current = [];
    currentIndexRef.current = -1;
    playedShuffleIndicesRef.current = new Set();
    clearPersistedPlaybackState();
    stopAudioElement();
    setQueue([]);
    setCurrentIndex(-1);
  }, [stopAudioElement]);

  // Hydrate saved queue + exact track position once libraryTracks loads (paused to respect autoplay policy)
  useEffect(() => {
    if (hasHydratedPlaybackRef.current || libraryLoading || demoMode) return;
    if (libraryTracks.length === 0) return;

    hasHydratedPlaybackRef.current = true;
    if (queueRef.current.length > 0) return;

    const saved = readPersistedPlaybackState();
    if (!saved) return;

    const byId = new Map(libraryTracks.map((t) => [t.id, t]));
    const hydratedQueue: Track[] = [];
    for (const id of saved.queueIds) {
      const found = byId.get(id);
      if (found) hydratedQueue.push(found);
    }
    if (hydratedQueue.length === 0) {
      clearPersistedPlaybackState();
      return;
    }

    let restoredIndex = hydratedQueue.findIndex((t) => t.id === saved.currentTrackId);
    if (restoredIndex < 0) {
      const directTrack = byId.get(saved.currentTrackId);
      if (directTrack) {
        hydratedQueue.unshift(directTrack);
        restoredIndex = 0;
      } else {
        restoredIndex = 0;
      }
    }

    const restoredTrack = hydratedQueue[restoredIndex];
    if (!restoredTrack || !isSafeStreamUrl(restoredTrack.streamUrl)) return;

    const restoredDuration = restoredTrack.durationMs ? restoredTrack.durationMs / 1000 : 0;
    const safeResumeTime =
      restoredDuration > 0 ? Math.min(saved.currentTime, Math.max(0, restoredDuration - 1)) : saved.currentTime;

    const hydrateSessionId = playSessionRef.current;

    queueRef.current = hydratedQueue;
    currentIndexRef.current = restoredIndex;
    activeTrackRef.current = restoredTrack;
    playedShuffleIndicesRef.current = new Set([restoredIndex]);
    pendingResumeTimeRef.current = safeResumeTime > 0 ? safeResumeTime : null;

    setQueue(hydratedQueue);
    setCurrentIndex(restoredIndex);
    setCurrentTime(safeResumeTime);
    setDuration(restoredDuration);

    // Hydrate from IndexedDB cache if already present (0 bytes), otherwise keep lazy stream URL
    void (async () => {
      const cached = isAudioCacheEnabled() ? await getCachedTrackBlob(restoredTrack.id) : null;
      if (playSessionRef.current !== hydrateSessionId) return;

      const slot = getActiveSlot();
      const activeAudio = getSlotAudio(slot);
      if (!activeAudio) return;

      activeAudio.volume = isMutedRef.current ? 0 : volumeRef.current;
      activeAudio.muted = isMutedRef.current;

      if (cached) {
        const blobUrl = URL.createObjectURL(cached.blob);
        setPlayingFromLocalCache(true);
        setSlotAudioSource(slot, blobUrl, true);
        activeAudio.load();
      } else if (
        offlineModeRef.current ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        // Offline & not cached: leave <audio> src unset so no startup error fires; pressing Play delegates to loadAndPlay()
        setPlayingFromLocalCache(false);
      } else {
        setPlayingFromLocalCache(false);
        setSlotAudioSource(slot, restoredTrack.streamUrl, false);
        activeAudio.load();
      }
    })();
  }, [libraryTracks, libraryLoading, demoMode, getActiveSlot, getSlotAudio, setSlotAudioSource]);

  // Stop and clear queue cleanly when toggling between Demo Mode and Google Drive Mode
  const initialDemoModeMountRef = useRef<boolean>(true);
  useEffect(() => {
    if (initialDemoModeMountRef.current) {
      initialDemoModeMountRef.current = false;
      return;
    }
    queueRef.current = [];
    currentIndexRef.current = -1;
    playedShuffleIndicesRef.current = new Set();
    stopAudioElement();
    setQueue([]);
    setCurrentIndex(-1);
  }, [demoMode, stopAudioElement]);

  // Persist snapshot on pagehide (tab close / mobile app backgrounding)
  useEffect(() => {
    const handlePageHide = () => {
      persistPlaybackSnapshot(true);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, [persistPlaybackSnapshot]);

  const playTrack = useCallback(
    (track: Track, contextList?: Track[]) => {
      const list = contextList && contextList.length > 0 ? contextList : [track];
      const idx = list.findIndex((item) => item.id === track.id);
      const nextQueue = idx >= 0 ? [...list] : [track, ...list];
      const nextIdx = idx >= 0 ? idx : 0;

      queueRef.current = nextQueue;
      currentIndexRef.current = nextIdx;
      playedShuffleIndicesRef.current = new Set([nextIdx]);

      setQueue(nextQueue);
      setCurrentIndex(nextIdx);
      setUserPlayTrigger((prev) => prev + 1);
      loadAndPlay(nextQueue[nextIdx]);
    },
    [loadAndPlay]
  );

  const playList = useCallback(
    (tracks: Track[], startIndex = 0, options?: { shuffle?: boolean }) => {
      if (tracks.length === 0) return;
      const shouldShuffle = options?.shuffle ?? false;
      const ordered = [...tracks];
      let targetIdx = Math.min(Math.max(0, startIndex), tracks.length - 1);

      if (shouldShuffle) {
        shuffleRef.current = true;
        setShuffle(true);
        try {
          window.localStorage.setItem(PREF_SHUFFLE_KEY, 'true');
        } catch {
          // Ignore storage error
        }
        for (let i = ordered.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          const temp = ordered[i];
          ordered[i] = ordered[j];
          ordered[j] = temp;
        }
        targetIdx = 0;
      }

      queueRef.current = ordered;
      currentIndexRef.current = targetIdx;
      playedShuffleIndicesRef.current = new Set([targetIdx]);

      setQueue(ordered);
      setCurrentIndex(targetIdx);
      setUserPlayTrigger((prev) => prev + 1);
      loadAndPlay(ordered[targetIdx]);
    },
    [loadAndPlay]
  );

  const addToQueue = useCallback(
    (track: Track) => {
      const prevQueue = queueRef.current;
      if (prevQueue.length === 0) {
        const nextQueue = [track];
        queueRef.current = nextQueue;
        currentIndexRef.current = 0;
        playedShuffleIndicesRef.current = new Set([0]);
        setQueue(nextQueue);
        setCurrentIndex(0);
        loadAndPlay(track);
      } else {
        const nextQueue = [...prevQueue, track];
        queueRef.current = nextQueue;
        setQueue(nextQueue);
        persistPlaybackSnapshot(true);
      }
      showToast(`"${track.title}" añadida a la cola.`, 'info');
    },
    [loadAndPlay, persistPlaybackSnapshot, showToast]
  );

  const playNextInQueue = useCallback(
    (track: Track) => {
      const prevQueue = queueRef.current;
      const prevIdx = currentIndexRef.current;
      if (prevQueue.length === 0 || prevIdx < 0) {
        const nextQueue = [track];
        queueRef.current = nextQueue;
        currentIndexRef.current = 0;
        playedShuffleIndicesRef.current = new Set([0]);
        setQueue(nextQueue);
        setCurrentIndex(0);
        loadAndPlay(track);
      } else {
        const insertAt = prevIdx + 1;
        const nextQueue = [...prevQueue];
        nextQueue.splice(insertAt, 0, track);

        const shifted = new Set<number>();
        for (const idx of playedShuffleIndicesRef.current) {
          shifted.add(idx >= insertAt ? idx + 1 : idx);
        }
        playedShuffleIndicesRef.current = shifted;

        queueRef.current = nextQueue;
        clearStandbyPreload();
        setQueue(nextQueue);
        persistPlaybackSnapshot(true);
      }
      showToast(`"${track.title}" sonará a continuación.`, 'info');
    },
    [clearStandbyPreload, loadAndPlay, persistPlaybackSnapshot, showToast]
  );

  const removeFromQueue = useCallback(
    (index: number) => {
      const prevQueue = queueRef.current;
      const prevIdx = currentIndexRef.current;
      if (index < 0 || index >= prevQueue.length) return;

      const nextQueue = prevQueue.filter((_, idx) => idx !== index);

      const remapped = new Set<number>();
      for (const idx of playedShuffleIndicesRef.current) {
        if (idx < index) remapped.add(idx);
        else if (idx > index) remapped.add(idx - 1);
      }
      playedShuffleIndicesRef.current = remapped;

      if (nextQueue.length === 0) {
        queueRef.current = [];
        currentIndexRef.current = -1;
        clearPersistedPlaybackState();
        setQueue([]);
        setCurrentIndex(-1);
        stopAudioElement();
        return;
      }

      clearStandbyPreload();

      if (index < prevIdx) {
        const nextIdx = prevIdx - 1;
        queueRef.current = nextQueue;
        currentIndexRef.current = nextIdx;
        setQueue(nextQueue);
        setCurrentIndex(nextIdx);
        persistPlaybackSnapshot(true);
      } else if (index === prevIdx) {
        const nextIdx = Math.min(index, nextQueue.length - 1);
        queueRef.current = nextQueue;
        currentIndexRef.current = nextIdx;
        playedShuffleIndicesRef.current.add(nextIdx);
        setQueue(nextQueue);
        setCurrentIndex(nextIdx);
        loadAndPlay(nextQueue[nextIdx]);
      } else {
        queueRef.current = nextQueue;
        setQueue(nextQueue);
        persistPlaybackSnapshot(true);
      }
    },
    [clearStandbyPreload, loadAndPlay, persistPlaybackSnapshot, stopAudioElement]
  );

  const jumpToQueueIndex = useCallback(
    (index: number) => {
      const currentQueue = queueRef.current;
      if (index < 0 || index >= currentQueue.length) return;
      currentIndexRef.current = index;
      playedShuffleIndicesRef.current.add(index);
      setCurrentIndex(index);
      loadAndPlay(currentQueue[index]);
    },
    [loadAndPlay]
  );

  const nextTrack = useCallback(() => {
    const currentQueue = queueRef.current;
    const prevIdx = currentIndexRef.current;
    const isShuffle = shuffleRef.current;
    const repeatMode = repeatRef.current;

    if (currentQueue.length === 0) return;

    if (isShuffle) {
      if (prevIdx >= 0) {
        playedShuffleIndicesRef.current.add(prevIdx);
      }
      const unplayed: number[] = [];
      for (let i = 0; i < currentQueue.length; i += 1) {
        if (!playedShuffleIndicesRef.current.has(i)) {
          unplayed.push(i);
        }
      }

      if (unplayed.length > 0) {
        const nextIdx = unplayed[Math.floor(Math.random() * unplayed.length)];
        playedShuffleIndicesRef.current.add(nextIdx);
        currentIndexRef.current = nextIdx;
        setCurrentIndex(nextIdx);
        loadAndPlay(currentQueue[nextIdx]);
        return;
      }

      if (repeatMode === 'all') {
        const candidates: number[] = [];
        for (let i = 0; i < currentQueue.length; i += 1) {
          if (currentQueue.length === 1 || i !== prevIdx) {
            candidates.push(i);
          }
        }
        const nextIdx = candidates[Math.floor(Math.random() * candidates.length)];
        playedShuffleIndicesRef.current = new Set([nextIdx]);
        currentIndexRef.current = nextIdx;
        setCurrentIndex(nextIdx);
        loadAndPlay(currentQueue[nextIdx]);
        return;
      }

      setIsPlaying(false);
      return;
    }

    if (prevIdx + 1 < currentQueue.length) {
      const nextIdx = prevIdx + 1;
      currentIndexRef.current = nextIdx;
      playedShuffleIndicesRef.current.add(nextIdx);
      setCurrentIndex(nextIdx);
      loadAndPlay(currentQueue[nextIdx]);
    } else if (repeatMode === 'all') {
      currentIndexRef.current = 0;
      playedShuffleIndicesRef.current = new Set([0]);
      setCurrentIndex(0);
      loadAndPlay(currentQueue[0]);
    } else {
      setIsPlaying(false);
    }
  }, [loadAndPlay]);

  const prevTrack = useCallback(() => {
    const audio = getActiveAudio();
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      syncMediaSessionPosition(audio);
      return;
    }

    const currentQueue = queueRef.current;
    const prevIdx = currentIndexRef.current;
    const repeatMode = repeatRef.current;
    if (currentQueue.length === 0) return;

    if (prevIdx > 0) {
      const targetIdx = prevIdx - 1;
      currentIndexRef.current = targetIdx;
      playedShuffleIndicesRef.current.add(targetIdx);
      setCurrentIndex(targetIdx);
      loadAndPlay(currentQueue[targetIdx]);
    } else if (repeatMode === 'all') {
      const lastIdx = currentQueue.length - 1;
      currentIndexRef.current = lastIdx;
      playedShuffleIndicesRef.current.add(lastIdx);
      setCurrentIndex(lastIdx);
      loadAndPlay(currentQueue[lastIdx]);
    } else if (audio) {
      audio.currentTime = 0;
      setCurrentTime(0);
      syncMediaSessionPosition(audio);
    }
  }, [getActiveAudio, loadAndPlay]);

  const togglePlay = useCallback(() => {
    const audio = getActiveAudio();
    const track = activeTrackRef.current;
    if (!audio || !track) return;

    if (audio.paused) {
      if (!audio.getAttribute('src') && isSafeStreamUrl(track.streamUrl)) {
        loadAndPlay(track);
        return;
      }
      if (pendingResumeTimeRef.current !== null && audio.readyState >= 1) {
        const maxDur = Number.isFinite(audio.duration) ? audio.duration : pendingResumeTimeRef.current;
        audio.currentTime = Math.max(0, Math.min(pendingResumeTimeRef.current, maxDur));
        pendingResumeTimeRef.current = null;
      }
      const sessionId = playSessionRef.current;
      audio
        .play()
        .then(() => {
          if (playSessionRef.current !== sessionId) return;
          setIsPlaying(true);
          syncMediaSessionPosition(audio);
        })
        .catch((err: unknown) => {
          if (playSessionRef.current !== sessionId) return;
          if (err instanceof Error && err.name === 'AbortError') return;
          setIsPlaying(false);
        });
    } else {
      audio.pause();
      setIsPlaying(false);
      persistPlaybackSnapshot(true);
    }
  }, [getActiveAudio, loadAndPlay, persistPlaybackSnapshot]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = getActiveAudio();
      if (!audio || !Number.isFinite(seconds)) return;
      const maxDuration = Number.isFinite(audio.duration) ? audio.duration : duration;
      const clamped = Math.max(0, Math.min(seconds, maxDuration || seconds));
      pendingResumeTimeRef.current = null;
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      syncMediaSessionPosition(audio);
      persistPlaybackSnapshot(true, clamped);
    },
    [duration, getActiveAudio, persistPlaybackSnapshot]
  );

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      const audio = getActiveAudio();
      if (!audio || !activeTrackRef.current) return;
      seekTo(audio.currentTime + deltaSeconds);
    },
    [getActiveAudio, seekTo]
  );

  const setVolume = useCallback((value: number) => {
    const clamped = Math.min(1, Math.max(0, value));
    volumeRef.current = clamped;
    setVolumeState(clamped);
    if (clamped > 0) {
      isMutedRef.current = false;
      setIsMuted(false);
    }
    try {
      window.localStorage.setItem(PREF_VOLUME_KEY, String(clamped));
    } catch {
      // Ignore storage error
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      return next;
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    const next = !shuffleRef.current;
    shuffleRef.current = next;
    playedShuffleIndicesRef.current =
      currentIndexRef.current >= 0 ? new Set([currentIndexRef.current]) : new Set();
    if (next) {
      clearStandbyPreload();
    }
    setShuffle(next);
    try {
      window.localStorage.setItem(PREF_SHUFFLE_KEY, String(next));
    } catch {
      // Ignore storage error
    }
  }, [clearStandbyPreload]);

  const cycleRepeat = useCallback(() => {
    const prev = repeatRef.current;
    const next: RepeatMode = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
    repeatRef.current = next;
    if (next === 'one') {
      clearStandbyPreload();
    }
    setRepeat(next);
    try {
      window.localStorage.setItem(PREF_REPEAT_KEY, next);
    } catch {
      // Ignore storage error
    }
  }, [clearStandbyPreload]);

  // Sync volume & mute to active HTMLAudioElement (keep standby muted)
  useEffect(() => {
    const active = getActiveAudio();
    if (active) {
      active.volume = isMuted ? 0 : volume;
      active.muted = isMuted;
    }
    const standby = getStandbyAudio();
    if (standby) {
      standby.muted = true;
    }
  }, [volume, isMuted, getActiveAudio, getStandbyAudio]);

  // Attach stable listeners to both A/B <audio> elements (only active element drives UI)
  useEffect(() => {
    const elements = [audioARef.current, audioBRef.current].filter(
      (el): el is HTMLAudioElement => el !== null
    );
    if (elements.length === 0) return;

    const maybeReportPlay = (track: Track | null, audioDurationSec: number) => {
      if (!track) return;
      if (!demoModeRef.current && (track.isDemo || track.id.startsWith('demo-'))) return;
      const sessionKey = `${playSessionRef.current}:${track.id}`;
      if (reportedPlayKeyRef.current === sessionKey) return;
      reportedPlayKeyRef.current = sessionKey;
      const durationMs =
        Number.isFinite(audioDurationSec) && audioDurationSec > 0
          ? Math.round(audioDurationSec * 1000)
          : track.durationMs ?? undefined;
      void recordTrackPlayRef.current(track.id, durationMs);
    };

    const cleanups: Array<() => void> = [];

    for (const audio of elements) {
      const isActiveElement = () => getActiveAudio() === audio;

      const handleTimeUpdate = () => {
        if (!isActiveElement()) return;
        setCurrentTime(audio.currentTime);
        persistPlaybackSnapshot(false, audio.currentTime);
        maybePreloadNextTrack(audio);
      };

      const handleLoadedMetadata = () => {
        if (!isActiveElement()) return;
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration);
        }
        if (pendingResumeTimeRef.current !== null) {
          const target = Math.max(
            0,
            Math.min(
              pendingResumeTimeRef.current,
              Number.isFinite(audio.duration) && audio.duration > 0
                ? Math.max(0, audio.duration - 1)
                : pendingResumeTimeRef.current
            )
          );
          pendingResumeTimeRef.current = null;
          audio.currentTime = target;
          setCurrentTime(target);
        }
        syncMediaSessionPosition(audio);
        if (!audio.paused) {
          maybeReportPlay(activeTrackRef.current, audio.duration);
        }
      };

      const handlePlaying = () => {
        if (!isActiveElement()) return;
        setIsPlaying(true);
        setIsBuffering(false);
        setAudioError(null);
        syncMediaSessionPosition(audio);
        maybeReportPlay(activeTrackRef.current, audio.duration);
      };

      const handlePause = () => {
        if (!isActiveElement()) return;
        setIsPlaying(false);
        persistPlaybackSnapshot(true, audio.currentTime);
      };

      const handleWaiting = () => {
        if (!isActiveElement()) return;
        setIsBuffering(true);
      };

      const handleCanPlay = () => {
        if (!isActiveElement()) return;
        setIsBuffering(false);
      };

      const handleEnded = () => {
        if (!isActiveElement()) return;
        if (repeatRef.current === 'one' && activeTrackRef.current) {
          audio.currentTime = 0;
          const sessionId = playSessionRef.current + 1;
          playSessionRef.current = sessionId;
          reportedPlayKeyRef.current = null;
          audio
            .play()
            .then(() => {
              if (playSessionRef.current !== sessionId) return;
              setIsPlaying(true);
              syncMediaSessionPosition(audio);
            })
            .catch((err: unknown) => {
              if (playSessionRef.current !== sessionId) return;
              if (err instanceof Error && err.name === 'AbortError') return;
              setIsPlaying(false);
            });
          return;
        }
        nextTrack();
      };

      const handleError = () => {
        if (!isActiveElement()) {
          if (audio === getStandbyAudio()) {
            preloadedTrackIdRef.current = null;
            standbyCacheHitBytesRef.current = 0;
          }
          return;
        }
        setIsPlaying(false);
        setIsBuffering(false);

        const track = activeTrackRef.current;
        if (!track) return;

        // Mid-playback session expiry recovery: verify if owner session expired (skip probe while offline)
        if (
          !offlineModeRef.current &&
          (typeof navigator === 'undefined' || navigator.onLine !== false) &&
          !demoModeRef.current &&
          !track.isDemo &&
          track.streamUrl.startsWith('/api/stream/') &&
          !checkingSessionExpiryRef.current
        ) {
          const errorSessionId = playSessionRef.current;
          checkingSessionExpiryRef.current = true;
          void api
            .getOwnerStatus()
            .then((status) => {
              if (status && status.authenticated === false) {
                triggerOwnerAuthRequired();
              } else if (playSessionRef.current === errorSessionId) {
                setAudioError(
                  'No se pudo reproducir esta pista. Verifica tu conexión con Google Drive.'
                );
              }
            })
            .catch(() => {
              if (playSessionRef.current === errorSessionId) {
                setAudioError(
                  'No se pudo reproducir esta pista. Verifica tu conexión con Google Drive.'
                );
              }
            })
            .finally(() => {
              checkingSessionExpiryRef.current = false;
            });
          return;
        }

        setAudioError('No se pudo reproducir esta pista. Verifica tu conexión con Google Drive.');
      };

      audio.addEventListener('timeupdate', handleTimeUpdate);
      audio.addEventListener('loadedmetadata', handleLoadedMetadata);
      audio.addEventListener('playing', handlePlaying);
      audio.addEventListener('pause', handlePause);
      audio.addEventListener('waiting', handleWaiting);
      audio.addEventListener('canplay', handleCanPlay);
      audio.addEventListener('ended', handleEnded);
      audio.addEventListener('error', handleError);

      cleanups.push(() => {
        audio.removeEventListener('timeupdate', handleTimeUpdate);
        audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
        audio.removeEventListener('playing', handlePlaying);
        audio.removeEventListener('pause', handlePause);
        audio.removeEventListener('waiting', handleWaiting);
        audio.removeEventListener('canplay', handleCanPlay);
        audio.removeEventListener('ended', handleEnded);
        audio.removeEventListener('error', handleError);
      });
    }

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [getActiveAudio, getStandbyAudio, maybePreloadNextTrack, nextTrack, persistPlaybackSnapshot]);

  // Lock-screen Media Session API with real album cover (embedded IDB or Drive folder) + canvas fallback
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;

    let cancelled = false;

    const applyMediaMetadata = (artworkList: MediaImage[]) => {
      if (cancelled) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          artwork: artworkList,
        });
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
        navigator.mediaSession.setActionHandler('play', () => {
          const audio = getActiveAudio();
          if (audio && audio.paused) {
            togglePlay();
          }
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          getActiveAudio()?.pause();
        });
        navigator.mediaSession.setActionHandler('previoustrack', prevTrack);
        navigator.mediaSession.setActionHandler('nexttrack', nextTrack);
        navigator.mediaSession.setActionHandler('seekbackward', () => seekBy(-10));
        navigator.mediaSession.setActionHandler('seekforward', () => seekBy(10));
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') {
            seekTo(details.seekTime);
          }
        });
      } catch {
        // Some environments partially implement mediaSession
      }
    };

    const canvasFallbackUrl = getMediaSessionArtworkDataUrl(
      `${currentTrack.artist}-${currentTrack.album}`
    );
    const fallbackArtwork: MediaImage[] = canvasFallbackUrl
      ? [{ src: canvasFallbackUrl, sizes: '512x512', type: 'image/png' }]
      : [];

    // Apply immediately with server folder cover or canvas fallback so OS controls update with zero delay
    if (!currentTrack.isDemo && isSafeServerArtworkUrl(currentTrack.artworkUrl)) {
      applyMediaMetadata([
        { src: `${window.location.origin}${currentTrack.artworkUrl}`, sizes: '512x512' },
      ]);
    } else {
      applyMediaMetadata(fallbackArtwork);
    }

    // Upgrade to locally extracted embedded cover from IndexedDB when available
    if (!currentTrack.isDemo && !currentTrack.id.startsWith('demo-')) {
      void (async () => {
        const cachedArt = await getCachedArtworkBlob(currentTrack.id);
        if (cancelled || !cachedArt) return;
        const dataUrl = await blobToDataUrl(cachedArt.blob);
        if (cancelled || !dataUrl) return;
        applyMediaMetadata([{ src: dataUrl, sizes: '512x512', type: cachedArt.mimeType }]);
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [
    currentTrack,
    isPlaying,
    artworkRevision,
    getActiveAudio,
    togglePlay,
    prevTrack,
    nextTrack,
    seekBy,
    seekTo,
  ]);

  // Document title reflects currently playing track
  useEffect(() => {
    if (currentTrack && isPlaying) {
      document.title = `${currentTrack.title} · ${currentTrack.artist} — Black Music`;
    } else {
      document.title = 'Black Music — saenz.pe';
    }
  }, [currentTrack, isPlaying]);

  // Ensure BOTH <audio> elements, managed blob URLs, in-flight downloads, Media Session, and tab title are wiped on unmount
  useEffect(() => {
    const audioA = audioARef.current;
    const audioB = audioBRef.current;
    return () => {
      playSessionRef.current += 1;
      preloadedTrackIdRef.current = null;
      standbyCacheHitBytesRef.current = 0;

      if (loadAbortControllerRef.current) {
        loadAbortControllerRef.current.abort();
        loadAbortControllerRef.current = null;
      }
      if (preloadAbortControllerRef.current) {
        preloadAbortControllerRef.current.abort();
        preloadAbortControllerRef.current = null;
      }

      for (const audio of [audioA, audioB]) {
        if (audio) {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        }
      }

      for (const slot of ['A', 'B'] as const) {
        const url = slotBlobUrlsRef.current[slot];
        if (url) {
          URL.revokeObjectURL(url);
          slotBlobUrlsRef.current[slot] = null;
        }
      }

      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // Ignore unsupported mediaSession cleanup
        }
      }
      document.title = 'Black Music — saenz.pe';
    };
  }, []);

  const value = useMemo<PlayerContextValue>(
    () => ({
      currentTrack,
      queue: queueSynced,
      currentIndex,
      isPlaying,
      isBuffering,
      currentTime,
      duration,
      volume,
      isMuted,
      shuffle,
      repeat,
      queueOpen,
      audioError,
      cachedTrackIds,
      isCurrentTrackCached,
      userPlayTrigger,
      playTrack,
      playList,
      addToQueue,
      playNextInQueue,
      removeFromQueue,
      jumpToQueueIndex,
      clearQueue,
      togglePlay,
      nextTrack,
      prevTrack,
      seekTo,
      seekBy,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setQueueOpen,
    }),
    [
      currentTrack,
      queueSynced,
      currentIndex,
      isPlaying,
      isBuffering,
      currentTime,
      duration,
      volume,
      isMuted,
      shuffle,
      repeat,
      queueOpen,
      audioError,
      cachedTrackIds,
      isCurrentTrackCached,
      userPlayTrigger,
      playTrack,
      playList,
      addToQueue,
      playNextInQueue,
      removeFromQueue,
      jumpToQueueIndex,
      clearQueue,
      togglePlay,
      nextTrack,
      prevTrack,
      seekTo,
      seekBy,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
    ]
  );

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio ref={audioARef} preload="metadata" className="hidden" />
      <audio ref={audioBRef} preload="metadata" className="hidden" />
    </PlayerContext.Provider>
  );
};

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error('usePlayer must be used within PlayerProvider');
  }
  return ctx;
}
