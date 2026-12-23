import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import type {
  AuthStatus,
  HistoryItem,
  LibraryStats,
  Playlist,
  PlaylistDetail,
  SyncStatus,
  Track,
} from '../types/api';
import { getDemoTracks, getInitialDemoHistory, getInitialDemoPlaylists } from '../utils/demoTracks';

export interface ToastMessage {
  id: number;
  type: 'info' | 'success' | 'error';
  text: string;
}

const DEFAULT_AUTH_STATUS: AuthStatus = {
  configured: false,
  configSource: 'none',
  clientId: null,
  hasClientSecret: false,
  authenticated: false,
  redirectUri: '',
  user: null,
  selectedFolder: null,
};

const DEFAULT_SYNC_STATUS: SyncStatus = {
  status: 'idle',
  folderId: null,
  folderName: null,
  startedAt: null,
  finishedAt: null,
  lastSyncAt: null,
  foldersScanned: 0,
  filesFound: 0,
  tracksAdded: 0,
  tracksUpdated: 0,
  tracksRemoved: 0,
  error: null,
};

const EMPTY_STATS: LibraryStats = {
  totalTracks: 0,
  totalFavorites: 0,
  totalPlaylists: 0,
  totalArtists: 0,
  totalAlbums: 0,
  totalSizeBytes: 0,
  totalDurationMs: 0,
  lastSyncAt: null,
};

interface LibraryContextValue {
  authStatus: AuthStatus;
  syncStatus: SyncStatus;
  tracks: Track[];
  playlists: Playlist[];
  history: HistoryItem[];
  stats: LibraryStats;
  loading: boolean;
  backendOnline: boolean;
  demoMode: boolean;
  searchQuery: string;
  toasts: ToastMessage[];
  setSearchQuery: (q: string) => void;
  setDemoMode: (enabled: boolean) => void;
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: number) => void;
  refreshAll: () => Promise<void>;
  refreshAuth: () => Promise<AuthStatus | null>;
  refreshTracks: () => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  startSync: () => Promise<void>;
  cancelSync: () => Promise<void>;
  cancellingSync: boolean;
  toggleFavorite: (trackId: string, nextValue?: boolean) => Promise<Track | null>;
  recordTrackPlay: (trackId: string, durationMs?: number) => Promise<void>;
  createPlaylist: (payload: { name: string; description?: string; coverColor?: string }) => Promise<Playlist>;
  updatePlaylist: (
    id: string,
    payload: { name?: string; description?: string; coverColor?: string }
  ) => Promise<Playlist>;
  deletePlaylist: (id: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  getPlaylistDetail: (playlistId: string) => Promise<PlaylistDetail | null>;
  playlistRevision: number;
}

const TRACK_PAGE_SIZE = 500;

async function fetchAllTracks(): Promise<Track[]> {
  const all: Track[] = [];
  let offset = 0;

  while (true) {
    const page = await api.getTracks({
      limit: TRACK_PAGE_SIZE,
      offset,
      sort: 'title',
      order: 'asc',
    });
    all.push(...page.tracks);
    if (page.tracks.length === 0 || all.length >= page.total) {
      break;
    }
    offset += page.tracks.length;
  }

  return all;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export const LibraryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authStatus, setAuthStatus] = useState<AuthStatus>(DEFAULT_AUTH_STATUS);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(DEFAULT_SYNC_STATUS);
  const [realTracks, setRealTracks] = useState<Track[]>([]);
  const realTracksRef = useRef<Track[]>([]);
  realTracksRef.current = realTracks;
  const [realPlaylists, setRealPlaylists] = useState<Playlist[]>([]);
  const [realHistory, setRealHistory] = useState<HistoryItem[]>([]);
  const [realStats, setRealStats] = useState<LibraryStats>(EMPTY_STATS);
  const [loading, setLoading] = useState<boolean>(true);
  const [backendOnline, setBackendOnline] = useState<boolean>(true);

  const [demoMode, setDemoModeState] = useState<boolean>(false);
  const [demoTracks, setDemoTracks] = useState<Track[]>([]);
  const [demoPlaylists, setDemoPlaylists] = useState<PlaylistDetail[]>([]);
  const [demoHistory, setDemoHistory] = useState<HistoryItem[]>([]);
  const demoInitializedRef = useRef<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [playlistRevision, setPlaylistRevision] = useState<number>(0);
  const toastCounterRef = useRef<number>(1);
  const prevSyncStateRef = useRef<SyncStatus['status']>('idle');
  const syncRequestInFlightRef = useRef<boolean>(false);
  const syncAbortControllerRef = useRef<AbortController | null>(null);
  const [cancellingSync, setCancellingSync] = useState<boolean>(false);

  const showToast = useCallback((text: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = toastCounterRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const ensureDemoData = useCallback(() => {
    if (demoInitializedRef.current) return;
    const generated = getDemoTracks();
    setDemoTracks(generated);
    setDemoPlaylists(getInitialDemoPlaylists(generated));
    setDemoHistory(getInitialDemoHistory(generated));
    demoInitializedRef.current = true;
  }, []);

  const setDemoMode = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        ensureDemoData();
        setDemoModeState(true);
        showToast('Modo Demo activado con 5 pistas sintetizadas localmente.', 'success');
      } else {
        setDemoModeState(false);
        showToast('Modo Demo desactivado. Mostrando tu biblioteca de Google Drive.', 'info');
      }
    },
    [ensureDemoData, showToast]
  );

  const refreshAuth = useCallback(async (): Promise<AuthStatus | null> => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      setBackendOnline(true);
      return status;
    } catch {
      setBackendOnline(false);
      return null;
    }
  }, []);

  const refreshTracks = useCallback(async () => {
    try {
      const [tracks, stats] = await Promise.all([fetchAllTracks(), api.getLibraryStats()]);
      setRealTracks(tracks);
      setRealStats(stats);
      setBackendOnline(true);
    } catch {
      // Keep existing state if backend temporarily unreachable
    }
  }, []);

  const refreshPlaylists = useCallback(async () => {
    try {
      const list = await api.getPlaylists();
      setRealPlaylists(list);
      setRealStats((prev) => ({ ...prev, totalPlaylists: list.length }));
      setPlaylistRevision((r) => r + 1);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const items = await api.getHistory(50, true);
      setRealHistory(items);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const [authRes, syncRes, tracksRes, playlistsRes, historyRes, statsRes] =
        await Promise.allSettled([
          api.getAuthStatus(),
          api.getSyncStatus(),
          fetchAllTracks(),
          api.getPlaylists(),
          api.getHistory(50, true),
          api.getLibraryStats(),
        ]);

      let anyOk = false;
      if (authRes.status === 'fulfilled') {
        setAuthStatus(authRes.value);
        anyOk = true;
      }
      if (syncRes.status === 'fulfilled') {
        setSyncStatus(syncRes.value);
        prevSyncStateRef.current = syncRes.value.status;
        anyOk = true;
      }
      if (tracksRes.status === 'fulfilled') {
        setRealTracks(tracksRes.value);
        anyOk = true;
      }
      if (playlistsRes.status === 'fulfilled') {
        setRealPlaylists(playlistsRes.value);
        anyOk = true;
      }
      if (historyRes.status === 'fulfilled') {
        setRealHistory(historyRes.value);
        anyOk = true;
      }
      if (statsRes.status === 'fulfilled') {
        setRealStats(statsRes.value);
        anyOk = true;
      }
      setBackendOnline(anyOk);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Poll sync status while syncing
  useEffect(() => {
    if (syncStatus.status !== 'syncing') return;

    const timer = window.setInterval(async () => {
      try {
        const next = await api.getSyncStatus();
        // While a synchronous PHP POST /api/drive/sync request is still in flight,
        // only stream live progress counters and let startSync() finalize completion/errors once.
        if (syncRequestInFlightRef.current) {
          if (next.status === 'syncing') {
            setSyncStatus(next);
          }
          return;
        }
        setSyncStatus(next);
        if (prevSyncStateRef.current === 'syncing' && next.status !== 'syncing') {
          if (next.status === 'completed') {
            showToast(
              `Sincronización completada: ${next.filesFound} pistas encontradas (${next.tracksAdded} nuevas).`,
              'success'
            );
            await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
          } else if (next.status === 'cancelled') {
            showToast('Sincronización detenida. Se conservaron las pistas ya indexadas.', 'info');
            await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
          } else if (next.status === 'error') {
            showToast(next.error ?? 'Error al sincronizar con Google Drive.', 'error');
          }
        }
        prevSyncStateRef.current = next.status;
      } catch {
        // Ignore transient poll error
      }
    }, 1200);

    return () => window.clearInterval(timer);
  }, [syncStatus.status, refreshTracks, refreshPlaylists, refreshHistory, showToast]);

  const startSync = useCallback(async () => {
    if (demoMode) {
      showToast('Estás en Modo Demo. Desactívalo para sincronizar tu Google Drive.', 'info');
      return;
    }
    if (syncRequestInFlightRef.current) {
      return;
    }

    syncRequestInFlightRef.current = true;
    const controller = new AbortController();
    syncAbortControllerRef.current = controller;
    prevSyncStateRef.current = 'syncing';
    setSyncStatus((prev) => ({
      ...prev,
      status: 'syncing',
      error: null,
    }));

    try {
      const next = await api.startSync(controller.signal);
      if (syncAbortControllerRef.current === controller) {
        syncAbortControllerRef.current = null;
      }
      syncRequestInFlightRef.current = false;
      setSyncStatus(next);
      prevSyncStateRef.current = next.status;

      if (next.status === 'completed') {
        // Synchronous PHP 8.5 backend completed immediately: refresh library without waiting for poll tick
        await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
        showToast(
          `Sincronización completada: ${next.filesFound} pistas encontradas (${next.tracksAdded} nuevas).`,
          'success'
        );
      } else if (next.status === 'cancelled') {
        await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
        showToast('Sincronización detenida. Puedes volver a activarla cuando quieras.', 'info');
      } else if (next.status === 'error') {
        showToast(next.error ?? 'Error al sincronizar con Google Drive.', 'error');
      } else {
        showToast('Sincronizando tu carpeta de Google Drive...', 'info');
      }
    } catch (err) {
      if (syncAbortControllerRef.current === controller) {
        syncAbortControllerRef.current = null;
      }
      syncRequestInFlightRef.current = false;

      // User explicitly clicked "Detener": cancelSync() already updated state & toast
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }

      const isGatewayTimeout =
        err instanceof ApiError && (err.status === 524 || err.status === 504);
      const message =
        err instanceof ApiError
          ? err.message
          : 'No se pudo iniciar la sincronización con Google Drive.';
      try {
        const latest = await api.getSyncStatus();
        setSyncStatus(latest);
        prevSyncStateRef.current = latest.status;
        if (isGatewayTimeout && latest.status === 'syncing') {
          showToast(
            'La biblioteca es grande: la sincronización continúa en el servidor...',
            'info'
          );
          return;
        }
        if (latest.status === 'completed') {
          await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
          showToast(
            `Sincronización completada: ${latest.filesFound} pistas encontradas (${latest.tracksAdded} nuevas).`,
            'success'
          );
          return;
        }
        if (latest.status === 'cancelled') {
          await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
          return;
        }
      } catch {
        setSyncStatus((prev) => ({
          ...prev,
          status: 'error',
          error: message,
        }));
        prevSyncStateRef.current = 'error';
      }
      showToast(message, 'error');
    }
  }, [demoMode, refreshTracks, refreshPlaylists, refreshHistory, showToast]);

  const cancelSync = useCallback(async () => {
    if (demoMode || cancellingSync) return;
    setCancellingSync(true);
    try {
      // Abort the in-flight browser sync request immediately AND tell PHP to stop cleanly between batches
      if (syncAbortControllerRef.current) {
        syncAbortControllerRef.current.abort();
        syncAbortControllerRef.current = null;
      }
      syncRequestInFlightRef.current = false;

      const updated = await api.cancelSync();
      setSyncStatus(updated);
      prevSyncStateRef.current = updated.status;
      await Promise.all([refreshTracks(), refreshPlaylists(), refreshHistory()]);
      showToast('Sincronización detenida. Puedes volver a iniciarla cuando quieras.', 'info');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'No se pudo detener la sincronización.';
      showToast(msg, 'error');
    } finally {
      setCancellingSync(false);
    }
  }, [demoMode, cancellingSync, refreshTracks, refreshPlaylists, refreshHistory, showToast]);

  const toggleFavorite = useCallback(
    async (trackId: string, nextValue?: boolean): Promise<Track | null> => {
      if (demoMode) {
        let updatedTrack: Track | null = null;
        setDemoTracks((prev) =>
          prev.map((track) => {
            if (track.id !== trackId) return track;
            const isFavorite = nextValue ?? !track.isFavorite;
            updatedTrack = { ...track, isFavorite };
            return updatedTrack;
          })
        );
        if (updatedTrack) {
          const finalTrack = updatedTrack as Track;
          setDemoPlaylists((prev) =>
            prev.map((pl) => ({
              ...pl,
              tracks: pl.tracks.map((item) =>
                item.track.id === trackId ? { ...item, track: finalTrack } : item
              ),
            }))
          );
          setDemoHistory((prev) =>
            prev.map((h) => (h.track.id === trackId ? { ...h, track: finalTrack } : h))
          );
        }
        return updatedTrack;
      }

      if (trackId.startsWith('demo-')) {
        return null;
      }

      try {
        const existing = realTracksRef.current.find((t) => t.id === trackId);
        const updated = await api.toggleFavorite(trackId, nextValue);
        const favoriteDelta =
          existing && existing.isFavorite !== updated.isFavorite
            ? updated.isFavorite
              ? 1
              : -1
            : 0;

        setRealTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...updated } : t)));
        setRealHistory((prev) =>
          prev.map((h) => (h.track.id === trackId ? { ...h, track: { ...h.track, ...updated } } : h))
        );
        if (favoriteDelta !== 0) {
          setRealStats((prev) => ({
            ...prev,
            totalFavorites: Math.max(0, prev.totalFavorites + favoriteDelta),
          }));
        }
        setPlaylistRevision((r) => r + 1);
        return updated;
      } catch (err) {
        showToast(
          err instanceof ApiError ? err.message : 'No se pudo actualizar favoritos.',
          'error'
        );
        return null;
      }
    },
    [demoMode, showToast]
  );

  const recordTrackPlay = useCallback(
    async (trackId: string, durationMs?: number): Promise<void> => {
      const nowIso = new Date().toISOString();
      if (demoMode) {
        let playedTrack: Track | null = null;
        setDemoTracks((prev) =>
          prev.map((track) => {
            if (track.id !== trackId) return track;
            playedTrack = {
              ...track,
              playCount: track.playCount + 1,
              lastPlayedAt: nowIso,
              durationMs: durationMs && durationMs > 0 ? Math.round(durationMs) : track.durationMs,
            };
            return playedTrack;
          })
        );
        if (playedTrack) {
          const snapshot = playedTrack as Track;
          setDemoHistory((prev) => {
            const filtered = prev.filter((item) => item.track.id !== trackId);
            return [{ historyId: Date.now(), playedAt: nowIso, track: snapshot }, ...filtered].slice(
              0,
              50
            );
          });
        }
        return;
      }

      if (trackId.startsWith('demo-')) {
        return;
      }

      try {
        const res = await api.recordPlay(trackId, durationMs);
        setRealTracks((prev) =>
          prev.map((t) => {
            if (t.id !== trackId) return t;
            if (res && typeof res === 'object' && 'id' in res) {
              return { ...t, ...res };
            }
            return {
              ...t,
              playCount: t.playCount + 1,
              lastPlayedAt: nowIso,
              durationMs: durationMs && durationMs > 0 ? Math.round(durationMs) : t.durationMs,
            };
          })
        );
        void refreshHistory();
      } catch {
        // Non-blocking playback telemetry
      }
    },
    [demoMode, refreshHistory]
  );

  const createPlaylist = useCallback(
    async (payload: {
      name: string;
      description?: string;
      coverColor?: string;
    }): Promise<Playlist> => {
      if (demoMode) {
        const now = new Date().toISOString();
        const created: PlaylistDetail = {
          id: `demo-pl-${Date.now()}`,
          name: payload.name.trim(),
          description: (payload.description ?? '').trim(),
          coverColor: payload.coverColor ?? '#0066FF',
          trackCount: 0,
          totalDurationMs: 0,
          createdAt: now,
          updatedAt: now,
          tracks: [],
        };
        setDemoPlaylists((prev) => [created, ...prev]);
        setPlaylistRevision((r) => r + 1);
        showToast(`Playlist "${created.name}" creada.`, 'success');
        return created;
      }

      const created = await api.createPlaylist(payload);
      await refreshPlaylists();
      showToast(`Playlist "${created.name}" creada.`, 'success');
      return created;
    },
    [demoMode, refreshPlaylists, showToast]
  );

  const updatePlaylist = useCallback(
    async (
      id: string,
      payload: { name?: string; description?: string; coverColor?: string }
    ): Promise<Playlist> => {
      if (demoMode) {
        let updated: Playlist | null = null;
        setDemoPlaylists((prev) =>
          prev.map((pl) => {
            if (pl.id !== id) return pl;
            const next: PlaylistDetail = {
              ...pl,
              name: payload.name !== undefined ? payload.name.trim() : pl.name,
              description:
                payload.description !== undefined ? payload.description.trim() : pl.description,
              coverColor: payload.coverColor ?? pl.coverColor,
              updatedAt: new Date().toISOString(),
            };
            updated = next;
            return next;
          })
        );
        setPlaylistRevision((r) => r + 1);
        showToast('Playlist actualizada.', 'success');
        if (!updated) throw new Error('Playlist no encontrada');
        return updated;
      }

      const updated = await api.updatePlaylist(id, payload);
      await refreshPlaylists();
      showToast('Playlist actualizada.', 'success');
      return updated;
    },
    [demoMode, refreshPlaylists, showToast]
  );

  const deletePlaylist = useCallback(
    async (id: string): Promise<void> => {
      if (demoMode) {
        setDemoPlaylists((prev) => prev.filter((pl) => pl.id !== id));
        setPlaylistRevision((r) => r + 1);
        showToast('Playlist eliminada.', 'info');
        return;
      }

      await api.deletePlaylist(id);
      await refreshPlaylists();
      showToast('Playlist eliminada.', 'info');
    },
    [demoMode, refreshPlaylists, showToast]
  );

  const addTrackToPlaylist = useCallback(
    async (playlistId: string, trackId: string): Promise<void> => {
      if (demoMode) {
        const track = demoTracks.find((t) => t.id === trackId);
        if (!track) return;
        let alreadyExists = false;
        setDemoPlaylists((prev) =>
          prev.map((pl) => {
            if (pl.id !== playlistId) return pl;
            if (pl.tracks.some((item) => item.track.id === trackId)) {
              alreadyExists = true;
              return pl;
            }
            const nextTracks = [
              ...pl.tracks,
              {
                position: pl.tracks.length + 1,
                addedAt: new Date().toISOString(),
                track,
              },
            ];
            return {
              ...pl,
              tracks: nextTracks,
              trackCount: nextTracks.length,
              totalDurationMs: nextTracks.reduce((sum, item) => sum + (item.track.durationMs ?? 0), 0),
              updatedAt: new Date().toISOString(),
            };
          })
        );
        setPlaylistRevision((r) => r + 1);
        showToast(
          alreadyExists ? 'La canción ya está en esta playlist.' : 'Añadida a la playlist.',
          alreadyExists ? 'info' : 'success'
        );
        return;
      }

      await api.addTrackToPlaylist(playlistId, trackId);
      await refreshPlaylists();
      showToast('Añadida a la playlist.', 'success');
    },
    [demoMode, demoTracks, refreshPlaylists, showToast]
  );

  const removeTrackFromPlaylist = useCallback(
    async (playlistId: string, trackId: string): Promise<void> => {
      if (demoMode) {
        setDemoPlaylists((prev) =>
          prev.map((pl) => {
            if (pl.id !== playlistId) return pl;
            const nextTracks = pl.tracks
              .filter((item) => item.track.id !== trackId)
              .map((item, index) => ({ ...item, position: index + 1 }));
            return {
              ...pl,
              tracks: nextTracks,
              trackCount: nextTracks.length,
              totalDurationMs: nextTracks.reduce((sum, item) => sum + (item.track.durationMs ?? 0), 0),
              updatedAt: new Date().toISOString(),
            };
          })
        );
        setPlaylistRevision((r) => r + 1);
        showToast('Canción quitada de la playlist.', 'info');
        return;
      }

      await api.removeTrackFromPlaylist(playlistId, trackId);
      await refreshPlaylists();
      showToast('Canción quitada de la playlist.', 'info');
    },
    [demoMode, refreshPlaylists, showToast]
  );

  const getPlaylistDetail = useCallback(
    async (playlistId: string): Promise<PlaylistDetail | null> => {
      if (demoMode) {
        const found = demoPlaylists.find((pl) => pl.id === playlistId);
        return found ? { ...found } : null;
      }
      try {
        return await api.getPlaylist(playlistId);
      } catch {
        return null;
      }
    },
    [demoMode, demoPlaylists]
  );

  const demoStats = useMemo<LibraryStats>(() => {
    const artists = new Set(demoTracks.map((t) => t.artist));
    const albums = new Set(demoTracks.map((t) => t.album));
    return {
      totalTracks: demoTracks.length,
      totalFavorites: demoTracks.filter((t) => t.isFavorite).length,
      totalPlaylists: demoPlaylists.length,
      totalArtists: artists.size,
      totalAlbums: albums.size,
      totalSizeBytes: demoTracks.reduce((sum, t) => sum + t.sizeBytes, 0),
      totalDurationMs: demoTracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0),
      lastSyncAt: new Date().toISOString(),
    };
  }, [demoTracks, demoPlaylists]);

  const activeTracks = demoMode ? demoTracks : realTracks;
  const activePlaylists: Playlist[] = useMemo(() => {
    if (!demoMode) return realPlaylists;
    return demoPlaylists.map(({ tracks: _ignored, ...rest }) => rest);
  }, [demoMode, realPlaylists, demoPlaylists]);
  const activeHistory = demoMode ? demoHistory : realHistory;
  const activeStats = demoMode ? demoStats : realStats;

  const value = useMemo<LibraryContextValue>(
    () => ({
      authStatus,
      syncStatus,
      tracks: activeTracks,
      playlists: activePlaylists,
      history: activeHistory,
      stats: activeStats,
      loading,
      backendOnline,
      demoMode,
      searchQuery,
      toasts,
      setSearchQuery,
      setDemoMode,
      showToast,
      dismissToast,
      refreshAll,
      refreshAuth,
      refreshTracks,
      refreshPlaylists,
      refreshHistory,
      startSync,
      cancelSync,
      cancellingSync,
      toggleFavorite,
      recordTrackPlay,
      createPlaylist,
      updatePlaylist,
      deletePlaylist,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      getPlaylistDetail,
      playlistRevision,
    }),
    [
      authStatus,
      syncStatus,
      activeTracks,
      activePlaylists,
      activeHistory,
      activeStats,
      loading,
      backendOnline,
      demoMode,
      searchQuery,
      toasts,
      setDemoMode,
      showToast,
      dismissToast,
      refreshAll,
      refreshAuth,
      refreshTracks,
      refreshPlaylists,
      refreshHistory,
      startSync,
      cancelSync,
      cancellingSync,
      toggleFavorite,
      recordTrackPlay,
      createPlaylist,
      updatePlaylist,
      deletePlaylist,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      getPlaylistDetail,
      playlistRevision,
    ]
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
};

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) {
    throw new Error('useLibrary must be used within LibraryProvider');
  }
  return ctx;
}
