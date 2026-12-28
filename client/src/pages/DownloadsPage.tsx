import React, { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  ArrowLeft,
  Disc3,
  Download,
  HardDrive,
  Play,
  Settings,
  Shuffle,
  User,
  Zap,
} from 'lucide-react';
import type { AppShellOutletContext } from '../components/Layout/AppShell';
import { TrackTable } from '../components/Library/TrackTable';
import { TrackArtwork } from '../components/Player/TrackArtwork';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { useViewportLayout } from '../hooks/useViewportLayout';
import type { Track } from '../types/api';
import {
  getAudioCacheStats,
  removeCachedTrack,
  subscribeAudioCache,
  type AudioCacheStats,
} from '../utils/audioCache';
import { formatBytes, formatTotalDuration } from '../utils/format';
import { compareAlbumTracks } from '../utils/trackOrder';

type DownloadsViewMode = 'tracks' | 'artist' | 'album';

export const DownloadsPage: React.FC = () => {
  const { openNewPlaylistModal } = useOutletContext<AppShellOutletContext>();
  const { tracks, showToast } = useLibrary();
  const { cachedTrackIds, playList } = usePlayer();
  const viewportLayout = useViewportLayout();
  const isLandscapePhone = viewportLayout === 'mobile-landscape';

  const [viewMode, setViewMode] = useState<DownloadsViewMode>('tracks');
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<AudioCacheStats | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void getAudioCacheStats().then((stats) => {
        if (active) setCacheStats(stats);
      });
    };
    refresh();
    const unsub = subscribeAudioCache(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const downloadedTracks = useMemo(
    () => tracks.filter((t) => !t.isDemo && cachedTrackIds.has(t.id)),
    [tracks, cachedTrackIds]
  );

  const artists = useMemo(() => {
    const groups = new Map<string, { tracks: Track[]; albums: Set<string>; coverTrack: Track }>();
    for (const track of downloadedTracks) {
      const key = track.artist || 'Artista desconocido';
      const albumName = track.album || 'Sin álbum';
      const existing = groups.get(key);
      if (existing) {
        existing.tracks.push(track);
        existing.albums.add(albumName);
        if (!existing.coverTrack.artworkUrl && track.artworkUrl) {
          existing.coverTrack = track;
        }
      } else {
        groups.set(key, {
          tracks: [track],
          albums: new Set([albumName]),
          coverTrack: track,
        });
      }
    }
    return Array.from(groups.entries())
      .map(([name, info]) => ({
        name,
        tracks: [...info.tracks].sort((a, b) => a.title.localeCompare(b.title, 'es')),
        albumCount: info.albums.size,
        coverTrack: info.coverTrack,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [downloadedTracks]);

  const albums = useMemo(() => {
    const groups = new Map<string, { artist: string; tracks: Track[]; coverTrack: Track }>();
    for (const track of downloadedTracks) {
      const key = track.album || 'Sin álbum';
      const existing = groups.get(key);
      if (existing) {
        existing.tracks.push(track);
        if (!existing.coverTrack.artworkUrl && track.artworkUrl) {
          existing.coverTrack = track;
        }
      } else {
        groups.set(key, {
          artist: track.artist || 'Artista desconocido',
          tracks: [track],
          coverTrack: track,
        });
      }
    }
    return Array.from(groups.entries())
      .map(([name, info]) => ({
        name,
        artist: info.artist,
        tracks: [...info.tracks].sort((a, b) => compareAlbumTracks(a, b, 1)),
        coverTrack: info.coverTrack,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [downloadedTracks]);

  const activeTracks = useMemo(() => {
    if (viewMode === 'artist' && selectedArtist) {
      return downloadedTracks
        .filter((t) => (t.artist || 'Artista desconocido') === selectedArtist)
        .sort((a, b) => a.title.localeCompare(b.title, 'es'));
    }
    if (viewMode === 'album' && selectedAlbum) {
      return downloadedTracks
        .filter((t) => (t.album || 'Sin álbum') === selectedAlbum)
        .sort((a, b) => compareAlbumTracks(a, b, 1));
    }
    return [...downloadedTracks].sort((a, b) => a.title.localeCompare(b.title, 'es'));
  }, [downloadedTracks, viewMode, selectedArtist, selectedAlbum]);

  const totalDurationMs = useMemo(
    () => activeTracks.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
    [activeTracks]
  );

  const isArtistCatalog = viewMode === 'artist' && !selectedArtist;
  const isAlbumCatalog = viewMode === 'album' && !selectedAlbum;
  const isCatalog = isArtistCatalog || isAlbumCatalog;

  const handleSelectMode = (nextMode: DownloadsViewMode) => {
    setViewMode(nextMode);
    setSelectedArtist(null);
    setSelectedAlbum(null);
  };

  const handleRemoveFromCache = async (track: Track) => {
    const removed = await removeCachedTrack(track.id);
    if (removed) {
      showToast(`"${track.title}" quitada del caché local.`, 'info');
    }
  };

  return (
    <div className={`mx-auto max-w-6xl ${isLandscapePhone ? 'space-y-4 pb-4' : 'space-y-6 pb-8'}`}>
      {/* Hero Banner */}
      <div
        className={`flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[#00FF66]/20 bg-gradient-to-br from-[#00FF66]/10 via-[#0D1426]/90 to-[#0066FF]/10 ${
          isLandscapePhone ? 'p-4' : 'p-6'
        }`}
      >
        <div className="flex items-center gap-4">
          <div
            className={`flex shrink-0 items-center justify-center rounded-2xl border border-[#00FF66]/35 bg-[#00FF66]/15 text-[#00FF66] shadow-glow-green ${
              isLandscapePhone ? 'h-12 w-12' : 'h-16 w-16'
            }`}
          >
            <Download size={isLandscapePhone ? 22 : 28} />
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#00FF66]">
              <Zap size={12} />
              <span>Caché local · 0 KB de tráfico</span>
            </div>
            <h1
              className={`mt-0.5 font-bold tracking-tight text-white ${
                isLandscapePhone ? 'text-xl' : 'text-2xl sm:text-3xl'
              }`}
            >
              Descargadas
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9CA3AF]">
              <span>
                {downloadedTracks.length}{' '}
                {downloadedTracks.length === 1 ? 'canción en caché' : 'canciones en caché'}
              </span>
              {downloadedTracks.length > 0 && (
                <>
                  <span>·</span>
                  <span>{formatTotalDuration(totalDurationMs)}</span>
                </>
              )}
              {cacheStats && cacheStats.totalBytes > 0 && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-zinc-300">
                    <HardDrive size={11} className="text-[#2B82FF]" />
                    {formatBytes(cacheStats.totalBytes)}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isCatalog && activeTracks.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => playList(activeTracks, 0)}
                className="flex items-center gap-2 rounded-full bg-[#00FF66] px-5 py-2 text-sm font-semibold text-[#050811] shadow-glow-green transition hover:brightness-110 active:scale-95"
              >
                <Play size={15} className="fill-current" />
                <span>Reproducir</span>
              </button>
              <button
                type="button"
                onClick={() => playList(activeTracks, 0, { shuffle: true })}
                className="flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426] px-4 py-2 text-sm font-medium text-zinc-200 transition hover:border-[#00FF66]/50 hover:bg-[#121C36] hover:text-white"
              >
                <Shuffle size={15} />
                <span>Aleatorio</span>
              </button>
            </>
          )}
          <Link
            to="/settings"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0D1426] px-3.5 py-2 text-xs font-medium text-[#9CA3AF] transition hover:border-[#0066FF]/50 hover:text-white"
            title="Configurar tamaño máximo de caché"
          >
            <Settings size={13} />
            <span>Caché</span>
          </Link>
        </div>
      </div>

      {/* Sub-filter chips (only downloaded tracks, artists, or albums) */}
      {downloadedTracks.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'tracks', label: `Canciones (${downloadedTracks.length})` },
                { id: 'artist', label: `Por Artista (${artists.length})` },
                { id: 'album', label: `Por Álbum (${albums.length})` },
              ] as const
            ).map((chip) => {
              const active = viewMode === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => handleSelectMode(chip.id)}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-[#00FF66] text-[#050811] shadow-glow-green'
                      : 'border border-white/10 bg-[#0D1426] text-zinc-300 hover:border-[#00FF66]/45 hover:text-white'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {(selectedArtist || selectedAlbum) && (
            <button
              type="button"
              onClick={() => {
                setSelectedArtist(null);
                setSelectedAlbum(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
            >
              <ArrowLeft size={14} />
              <span>
                {selectedArtist ? 'Volver a Artistas descargados' : 'Volver a Álbumes descargados'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Empty state */}
      {downloadedTracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0D1426]/65 px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#00FF66]/10 text-[#00FF66]">
            <Download size={22} />
          </div>
          <p className="text-base font-semibold text-white">
            Aún no tienes canciones descargadas o en caché
          </p>
          <p className="mt-1.5 max-w-md text-sm text-[#9CA3AF]">
            Reproduce cualquier canción o pulsa «Guardar sin conexión» en un álbum, artista o
            playlist para tenerlas disponibles aquí al instante (0 KB de datos).
          </p>
          <Link
            to="/library"
            className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#0066FF] px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
          >
            <span>Explorar Biblioteca</span>
          </Link>
        </div>
      ) : isArtistCatalog ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {artists.map((artist) => (
            <div
              key={artist.name}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedArtist(artist.name)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedArtist(artist.name);
                }
              }}
              className="group relative flex cursor-pointer flex-col items-center rounded-2xl border border-white/[0.08] bg-[#0D1426]/75 p-4 text-center transition hover:border-[#00FF66]/45 hover:bg-[#121C36]"
            >
              <div className="relative mb-3 aspect-square w-full max-w-[160px]">
                <TrackArtwork
                  track={artist.coverTrack}
                  seed={`${artist.name}-${artist.coverTrack.album}`}
                  size="lg"
                  className="!h-full !w-full !rounded-full border border-white/10 shadow-lg"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playList(artist.tracks, 0);
                  }}
                  aria-label={`Reproducir descargadas de ${artist.name}`}
                  className="absolute bottom-2 right-2 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-[#00FF66] text-[#050811] opacity-0 shadow-glow-green transition hover:scale-105 group-hover:translate-y-0 group-hover:opacity-100"
                >
                  <Play size={15} className="ml-0.5 fill-current" />
                </button>
              </div>
              <p className="w-full truncate text-sm font-semibold text-white">{artist.name}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-[#9CA3AF]">
                <User size={11} className="text-[#00FF66]" />
                <span>
                  {artist.tracks.length} {artist.tracks.length === 1 ? 'descargada' : 'descargadas'}
                </span>
              </p>
            </div>
          ))}
        </div>
      ) : isAlbumCatalog ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {albums.map((album) => (
            <div
              key={album.name}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedAlbum(album.name)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedAlbum(album.name);
                }
              }}
              className="group relative flex cursor-pointer flex-col rounded-2xl border border-white/[0.08] bg-[#0D1426]/75 p-3.5 transition hover:border-[#00FF66]/45 hover:bg-[#121C36]"
            >
              <div className="relative mb-3 aspect-square w-full">
                <TrackArtwork
                  track={album.coverTrack}
                  seed={`${album.artist}-${album.name}`}
                  size="lg"
                  className="!h-full !w-full !rounded-xl border border-white/10 shadow-lg"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playList(album.tracks, 0);
                  }}
                  aria-label={`Reproducir descargadas de ${album.name}`}
                  className="absolute bottom-2 right-2 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-[#00FF66] text-[#050811] opacity-0 shadow-glow-green transition hover:scale-105 group-hover:translate-y-0 group-hover:opacity-100"
                >
                  <Play size={15} className="ml-0.5 fill-current" />
                </button>
              </div>
              <p className="truncate text-sm font-semibold text-white">{album.name}</p>
              <p className="mt-0.5 truncate text-xs text-[#9CA3AF]">{album.artist}</p>
              <p className="mt-1 flex items-center gap-1 text-[11px] text-[#00FF66]/85">
                <Disc3 size={11} />
                <span>
                  {album.tracks.length} {album.tracks.length === 1 ? 'pista en caché' : 'pistas en caché'}
                </span>
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {(selectedArtist || selectedAlbum) && (
            <div className="flex items-center gap-2 px-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#00FF66]">
                {selectedArtist ? 'Artista en caché:' : 'Álbum en caché:'}
              </span>
              <span className="text-sm font-bold text-white">
                {selectedArtist ?? selectedAlbum}
              </span>
            </div>
          )}
          <TrackTable
            tracks={activeTracks}
            showTrackNumber={Boolean(selectedAlbum)}
            onRemoveFromCache={(track) => void handleRemoveFromCache(track)}
            onOpenNewPlaylist={(track) => openNewPlaylistModal(track)}
            emptyTitle="No hay canciones en caché en esta selección"
            emptySubtitle="Descarga canciones o reprodúcelas para que aparezcan aquí."
          />
        </div>
      )}
    </div>
  );
};
