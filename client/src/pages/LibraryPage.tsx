import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, Disc3, Download, Play, Shuffle, User, X } from 'lucide-react';
import type { AppShellOutletContext } from '../components/Layout/AppShell';
import { OfflineDownloadButton } from '../components/Library/OfflineDownloadButton';
import { TrackTable } from '../components/Library/TrackTable';
import { TrackArtwork } from '../components/Player/TrackArtwork';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { useViewportLayout } from '../hooks/useViewportLayout';
import type { SortOrder, Track, TrackSortField } from '../types/api';
import { formatTotalDuration } from '../utils/format';
import { compareAlbumTracks } from '../utils/trackOrder';

type FilterMode = 'all' | 'offline' | 'artist' | 'album';

interface ArtistSummary {
  name: string;
  trackCount: number;
  albumCount: number;
  totalDurationMs: number;
  coverTrack: Track;
  tracks: Track[];
}

interface AlbumSummary {
  name: string;
  artist: string;
  trackCount: number;
  totalDurationMs: number;
  coverTrack: Track;
  tracks: Track[];
}

export const LibraryPage: React.FC = () => {
  const { openNewPlaylistModal } = useOutletContext<AppShellOutletContext>();
  const { tracks, searchQuery, setSearchQuery } = useLibrary();
  const { playList, cachedTrackIds } = usePlayer();
  const viewportLayout = useViewportLayout();
  const isLandscapePhone = viewportLayout === 'mobile-landscape';
  const [searchParams, setSearchParams] = useSearchParams();

  const rawMode = searchParams.get('mode');
  const filterMode: FilterMode =
    rawMode === 'offline' || rawMode === 'artist' || rawMode === 'album' ? rawMode : 'all';
  const selectedArtist = searchParams.get('artist');
  const selectedAlbum = searchParams.get('album');

  const [sortField, setSortField] = useState<TrackSortField>(() =>
    selectedAlbum ? 'trackNumber' : 'title'
  );
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [catalogOrder, setCatalogOrder] = useState<SortOrder>('asc');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const prevAlbumContextRef = useRef<boolean>(Boolean(selectedAlbum));

  useEffect(() => {
    const isAlbumNow = Boolean(selectedAlbum);
    if (isAlbumNow !== prevAlbumContextRef.current) {
      prevAlbumContextRef.current = isAlbumNow;
      if (isAlbumNow) {
        setSortField('trackNumber');
        setSortOrder('asc');
      } else {
        setSortField((prev) => (prev === 'trackNumber' ? 'title' : prev));
        setSortOrder('asc');
      }
    }
  }, [selectedAlbum]);

  const navigateToMode = (mode: FilterMode) => {
    if (mode === 'all') {
      setSearchParams({});
      return;
    }
    setSearchParams({ mode });
  };

  const openArtistView = (artistName: string) => {
    if (searchQuery) setSearchQuery('');
    setSearchParams({ mode: 'artist', artist: artistName });
  };

  const openAlbumView = (albumName: string, artistContext?: string, keepArtistContext = false) => {
    if (searchQuery) setSearchQuery('');
    const params: Record<string, string> = {
      mode: keepArtistContext && artistContext ? 'artist' : 'album',
      album: albumName,
    };
    if (artistContext && (keepArtistContext || albumName === 'Sin álbum')) {
      params.artist = artistContext;
    }
    setSearchParams(params);
  };

  const artists = useMemo<ArtistSummary[]>(() => {
    const groups = new Map<
      string,
      { tracks: Track[]; albums: Set<string>; totalDurationMs: number; coverTrack: Track }
    >();

    for (const track of tracks) {
      const key = track.artist || 'Artista desconocido';
      const albumName = track.album || 'Sin álbum';
      const existing = groups.get(key);
      if (existing) {
        existing.tracks.push(track);
        existing.albums.add(albumName);
        existing.totalDurationMs += track.durationMs ?? 0;
        if (!existing.coverTrack.artworkUrl && track.artworkUrl) {
          existing.coverTrack = track;
        }
      } else {
        groups.set(key, {
          tracks: [track],
          albums: new Set([albumName]),
          totalDurationMs: track.durationMs ?? 0,
          coverTrack: track,
        });
      }
    }

    const q = deferredSearchQuery.trim().toLowerCase();
    const dir = catalogOrder === 'asc' ? 1 : -1;

    return Array.from(groups.entries())
      .map(([name, info]) => ({
        name,
        trackCount: info.tracks.length,
        albumCount: info.albums.size,
        totalDurationMs: info.totalDurationMs,
        coverTrack: info.coverTrack,
        tracks: info.tracks,
      }))
      .filter((artist) => !q || artist.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, 'es') * dir);
  }, [tracks, deferredSearchQuery, catalogOrder]);

  const albums = useMemo<AlbumSummary[]>(() => {
    const groups = new Map<
      string,
      { artist: string; tracks: Track[]; totalDurationMs: number; coverTrack: Track }
    >();

    for (const track of tracks) {
      const key = track.album || 'Sin álbum';
      const existing = groups.get(key);
      if (existing) {
        existing.tracks.push(track);
        existing.totalDurationMs += track.durationMs ?? 0;
        if (!existing.coverTrack.artworkUrl && track.artworkUrl) {
          existing.coverTrack = track;
        }
      } else {
        groups.set(key, {
          artist: track.artist || 'Artista desconocido',
          tracks: [track],
          totalDurationMs: track.durationMs ?? 0,
          coverTrack: track,
        });
      }
    }

    const q = deferredSearchQuery.trim().toLowerCase();
    const dir = catalogOrder === 'asc' ? 1 : -1;

    return Array.from(groups.entries())
      .map(([name, info]) => ({
        name,
        artist: info.artist,
        trackCount: info.tracks.length,
        totalDurationMs: info.totalDurationMs,
        coverTrack: info.coverTrack,
        tracks: [...info.tracks].sort((a, b) => compareAlbumTracks(a, b, 1)),
      }))
      .filter(
        (album) =>
          !q ||
          album.name.toLowerCase().includes(q) ||
          album.artist.toLowerCase().includes(q)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'es') * dir);
  }, [tracks, deferredSearchQuery, catalogOrder]);

  const activeAlbumSummary = useMemo(() => {
    if (!selectedAlbum) return null;
    if (filterMode !== 'album' && filterMode !== 'artist') return null;

    let matching = tracks.filter((t) => {
      if ((t.album || 'Sin álbum') !== selectedAlbum) return false;
      if (selectedArtist) {
        return (t.artist || 'Artista desconocido') === selectedArtist;
      }
      return true;
    });

    if (matching.length === 0 && selectedArtist) {
      matching = tracks.filter((t) => (t.album || 'Sin álbum') === selectedAlbum);
    }
    if (matching.length === 0) return null;

    const orderedMatching = [...matching].sort((a, b) => compareAlbumTracks(a, b, 1));
    const coverTrack = orderedMatching.find((t) => Boolean(t.artworkUrl)) ?? orderedMatching[0];
    return {
      name: selectedAlbum,
      artist: selectedArtist || orderedMatching[0].artist || 'Artista desconocido',
      fromArtist: filterMode === 'artist' && Boolean(selectedArtist),
      trackCount: orderedMatching.length,
      totalDurationMs: orderedMatching.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
      coverTrack,
      tracks: orderedMatching,
    };
  }, [filterMode, selectedAlbum, selectedArtist, tracks]);

  const activeArtistSummary = useMemo(() => {
    if (filterMode !== 'artist' || !selectedArtist || activeAlbumSummary) return null;
    const matching = tracks.filter(
      (t) => (t.artist || 'Artista desconocido') === selectedArtist
    );
    if (matching.length === 0) return null;

    const albumGroups = new Map<
      string,
      { tracks: Track[]; totalDurationMs: number; coverTrack: Track }
    >();
    for (const track of matching) {
      const albumName = track.album || 'Sin álbum';
      const existing = albumGroups.get(albumName);
      if (existing) {
        existing.tracks.push(track);
        existing.totalDurationMs += track.durationMs ?? 0;
        if (!existing.coverTrack.artworkUrl && track.artworkUrl) {
          existing.coverTrack = track;
        }
      } else {
        albumGroups.set(albumName, {
          tracks: [track],
          totalDurationMs: track.durationMs ?? 0,
          coverTrack: track,
        });
      }
    }

    const artistAlbums: AlbumSummary[] = Array.from(albumGroups.entries())
      .map(([name, info]) => ({
        name,
        artist: selectedArtist,
        trackCount: info.tracks.length,
        totalDurationMs: info.totalDurationMs,
        coverTrack: info.coverTrack,
        tracks: [...info.tracks].sort((a, b) => compareAlbumTracks(a, b, 1)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    const coverTrack = matching.find((t) => Boolean(t.artworkUrl)) ?? matching[0];
    return {
      name: selectedArtist,
      trackCount: matching.length,
      albumCount: artistAlbums.length,
      albums: artistAlbums,
      totalDurationMs: matching.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
      coverTrack,
      tracks: matching,
    };
  }, [filterMode, selectedArtist, activeAlbumSummary, tracks]);

  const isArtistCatalogView = filterMode === 'artist' && !activeArtistSummary && !activeAlbumSummary;
  const isAlbumCatalogView = filterMode === 'album' && !activeAlbumSummary;
  const isCatalogView = isArtistCatalogView || isAlbumCatalogView;

  const offlineCount = useMemo(
    () => tracks.filter((t) => !t.isDemo && cachedTrackIds.has(t.id)).length,
    [tracks, cachedTrackIds]
  );

  const filteredTracks = useMemo(() => {
    if (isCatalogView) return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    const baseTracks = activeAlbumSummary
      ? activeAlbumSummary.tracks
      : activeArtistSummary
        ? activeArtistSummary.tracks
        : tracks;

    const list = baseTracks.filter((track) => {
      if (filterMode === 'offline') {
        if (track.isDemo || !cachedTrackIds.has(track.id)) return false;
      }
      if (q) {
        const hay = `${track.title} ${track.artist} ${track.album} ${track.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortOrder === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField) {
        case 'trackNumber':
          return compareAlbumTracks(a, b, dir);
        case 'artist':
          return a.artist.localeCompare(b.artist, 'es') * dir;
        case 'album': {
          const albCmp = a.album.localeCompare(b.album, 'es') * dir;
          return albCmp !== 0 ? albCmp : compareAlbumTracks(a, b, 1);
        }
        case 'playCount':
          return (a.playCount - b.playCount) * dir;
        case 'recent': {
          const tA = a.lastPlayedAt ? Date.parse(a.lastPlayedAt) : 0;
          const tB = b.lastPlayedAt ? Date.parse(b.lastPlayedAt) : 0;
          return (tA - tB) * dir;
        }
        case 'title':
        default:
          return a.title.localeCompare(b.title, 'es') * dir;
      }
    });
  }, [
    isCatalogView,
    activeAlbumSummary,
    activeArtistSummary,
    tracks,
    deferredSearchQuery,
    filterMode,
    cachedTrackIds,
    sortField,
    sortOrder,
  ]);

  const totalDurationMs = useMemo(
    () => filteredTracks.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
    [filteredTracks]
  );

  const handleSortChange = (field: TrackSortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'playCount' || field === 'recent' ? 'desc' : 'asc');
    }
  };

  const handleSelectFilterMode = (mode: FilterMode) => {
    // Always return to the catalog root when switching tabs or re-clicking active Artist/Album tab
    navigateToMode(mode);
  };

  return (
    <div className={`mx-auto max-w-6xl ${isLandscapePhone ? 'space-y-4 pb-4' : 'space-y-6 pb-8'}`}>
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            className={`font-bold tracking-tight text-white ${
              isLandscapePhone ? 'text-xl' : 'text-2xl sm:text-3xl'
            }`}
          >
            Biblioteca
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            {isArtistCatalogView ? (
              <>
                {artists.length} {artists.length === 1 ? 'artista' : 'artistas'}
                {searchQuery.trim() ? ` · Filtrando por "${searchQuery.trim()}"` : ''}
              </>
            ) : isAlbumCatalogView ? (
              <>
                {albums.length} {albums.length === 1 ? 'álbum' : 'álbumes'}
                {searchQuery.trim() ? ` · Filtrando por "${searchQuery.trim()}"` : ''}
              </>
            ) : (
              <>
                {filteredTracks.length} {filteredTracks.length === 1 ? 'canción' : 'canciones'} ·{' '}
                {formatTotalDuration(totalDurationMs)}
                {searchQuery.trim() ? ` · Filtrando por "${searchQuery.trim()}"` : ''}
              </>
            )}
          </p>
        </div>

        {!isCatalogView && filteredTracks.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => playList(filteredTracks, 0)}
              className="flex items-center gap-2 rounded-full bg-[#0066FF] px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
            >
              <Play size={15} className="fill-current" />
              <span>Reproducir</span>
            </button>
            <button
              type="button"
              onClick={() => playList(filteredTracks, 0, { shuffle: true })}
              className="flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
            >
              <Shuffle size={15} />
              <span>Aleatorio</span>
            </button>
            {filterMode !== 'offline' && !activeArtistSummary && !activeAlbumSummary && (
              <OfflineDownloadButton tracks={filteredTracks} />
            )}
          </div>
        )}
      </div>

      {/* Filter chips & Sort bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'Todas' },
              {
                id: 'offline',
                label: `Descargadas${offlineCount > 0 ? ` (${offlineCount})` : ''}`,
              },
              { id: 'artist', label: 'Por Artista' },
              { id: 'album', label: 'Por Álbum' },
            ] as const
          ).map((chip) => {
            const active = filterMode === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => handleSelectFilterMode(chip.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  active
                    ? chip.id === 'offline'
                      ? 'bg-[#00FF66] text-[#050811] shadow-glow-green'
                      : 'bg-[#0066FF] text-white shadow-glow'
                    : 'border border-white/10 bg-[#0D1426] text-zinc-300 hover:border-[#0066FF]/50 hover:text-white'
                }`}
              >
                {chip.id === 'offline' && <Download size={12} />}
                <span>{chip.label}</span>
              </button>
            );
          })}

          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="flex items-center gap-1 rounded-full border border-[#0066FF]/45 bg-[#0066FF]/15 px-3 py-1.5 text-xs font-medium text-[#93C5FD]"
            >
              <span>"{searchQuery.trim()}"</span>
              <X size={12} />
            </button>
          )}
        </div>

        {isCatalogView ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#9CA3AF]">Orden:</span>
            <button
              type="button"
              onClick={() => setCatalogOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
              title={
                catalogOrder === 'asc'
                  ? 'Orden A-Z (cambiar a Z-A)'
                  : 'Orden Z-A (cambiar a A-Z)'
              }
            >
              {catalogOrder === 'asc' ? (
                <>
                  <ArrowUp size={13} className="text-[#2B82FF]" />
                  <span>A–Z</span>
                </>
              ) : (
                <>
                  <ArrowDown size={13} className="text-[#2B82FF]" />
                  <span>Z–A</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <label htmlFor="library-sort" className="text-xs text-[#9CA3AF]">
              Ordenar por:
            </label>
            <select
              id="library-sort"
              value={sortField}
              onChange={(e) => handleSortChange(e.target.value as TrackSortField)}
              className="rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-medium text-zinc-200 outline-none focus:border-[#0066FF]"
            >
              <option value="trackNumber">Nº de pista</option>
              <option value="title">Título</option>
              <option value="artist">Artista</option>
              <option value="album">Álbum</option>
              <option value="playCount">Más escuchadas</option>
              <option value="recent">Recientes</option>
            </select>
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0D1426] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
              title={
                sortOrder === 'asc'
                  ? 'Orden ascendente (cambiar a descendente)'
                  : 'Orden descendente (cambiar a ascendente)'
              }
              aria-label={
                sortOrder === 'asc'
                  ? 'Cambiar a orden descendente'
                  : 'Cambiar a orden ascendente'
              }
            >
              {sortOrder === 'asc' ? (
                <>
                  <ArrowUp size={13} className="text-[#2B82FF]" />
                  <span>Asc</span>
                </>
              ) : (
                <>
                  <ArrowDown size={13} className="text-[#2B82FF]" />
                  <span>Desc</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* ARTIST CATALOG GRID (only artists listed, zero songs until clicked) */}
      {isArtistCatalogView && (
        <>
          {artists.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0D1426]/65 px-6 py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#0066FF]/15 text-[#2B82FF]">
                <User size={22} />
              </div>
              <p className="text-base font-semibold text-white">
                {searchQuery.trim()
                  ? 'No se encontraron artistas'
                  : 'No hay artistas en tu biblioteca'}
              </p>
              <p className="mt-1 max-w-sm text-sm text-[#9CA3AF]">
                {searchQuery.trim()
                  ? 'Prueba con otro término o limpia el filtro de búsqueda.'
                  : 'Sincroniza tu carpeta de Google Drive en Configuración para explorar tus artistas.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {artists.map((artist) => (
                <div
                  key={artist.name}
                  role="button"
                  tabIndex={0}
                  onClick={() => openArtistView(artist.name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openArtistView(artist.name);
                    }
                  }}
                  className="group relative flex cursor-pointer flex-col items-center rounded-2xl border border-white/[0.08] bg-[#0D1426]/75 p-4 text-center transition hover:border-[#0066FF]/45 hover:bg-[#121C36]"
                >
                  <div className="relative mb-3.5 aspect-square w-full max-w-[168px]">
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
                      title={`Reproducir ${artist.name}`}
                      aria-label={`Reproducir ${artist.name}`}
                      className="absolute bottom-2 right-2 flex h-10 w-10 translate-y-1 items-center justify-center rounded-full bg-[#0066FF] text-white opacity-0 shadow-glow transition hover:scale-105 hover:bg-[#2B82FF] group-hover:translate-y-0 group-hover:opacity-100"
                    >
                      <Play size={16} className="ml-0.5 fill-current" />
                    </button>
                  </div>
                  <p className="w-full truncate text-sm font-semibold text-white">
                    {artist.name}
                  </p>
                  <p className="mt-1 text-xs text-[#9CA3AF]">
                    {artist.albumCount} {artist.albumCount === 1 ? 'álbum' : 'álbumes'} ·{' '}
                    {artist.trackCount} {artist.trackCount === 1 ? 'canción' : 'canciones'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ALBUM CATALOG GRID (only albums listed, zero songs until clicked) */}
      {isAlbumCatalogView && (
        <>
          {albums.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0D1426]/65 px-6 py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#0066FF]/15 text-[#2B82FF]">
                <Disc3 size={22} />
              </div>
              <p className="text-base font-semibold text-white">
                {searchQuery.trim()
                  ? 'No se encontraron álbumes'
                  : 'No hay álbumes en tu biblioteca'}
              </p>
              <p className="mt-1 max-w-sm text-sm text-[#9CA3AF]">
                {searchQuery.trim()
                  ? 'Prueba con otro término o limpia el filtro de búsqueda.'
                  : 'Sincroniza tu carpeta de Google Drive en Configuración para explorar tus álbumes.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {albums.map((album) => (
                <div
                  key={album.name}
                  role="button"
                  tabIndex={0}
                  onClick={() => openAlbumView(album.name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openAlbumView(album.name);
                    }
                  }}
                  className="group relative flex cursor-pointer flex-col rounded-2xl border border-white/[0.08] bg-[#0D1426]/75 p-3.5 transition hover:border-[#0066FF]/45 hover:bg-[#121C36]"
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
                      title={`Reproducir ${album.name}`}
                      aria-label={`Reproducir ${album.name}`}
                      className="absolute bottom-2 right-2 flex h-10 w-10 translate-y-1 items-center justify-center rounded-full bg-[#0066FF] text-white opacity-0 shadow-glow transition hover:scale-105 hover:bg-[#2B82FF] group-hover:translate-y-0 group-hover:opacity-100"
                    >
                      <Play size={16} className="ml-0.5 fill-current" />
                    </button>
                  </div>
                  <p className="truncate text-sm font-semibold text-white">{album.name}</p>
                  <p className="mt-0.5 truncate text-xs text-[#9CA3AF]">{album.artist}</p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {album.trackCount} {album.trackCount === 1 ? 'canción' : 'canciones'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ARTIST DETAIL HEADER + DISCOGRAPHY (when user clicked an artist) */}
      {activeArtistSummary && (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => navigateToMode('artist')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
          >
            <ArrowLeft size={14} />
            <span>Volver a Artistas</span>
          </button>

          <div
            className={`flex flex-col items-center rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#0066FF]/15 via-[#0D1426]/90 to-[#00FF66]/[0.06] text-center sm:flex-row sm:text-left ${
              isLandscapePhone ? 'flex-row gap-4 p-4 text-left' : 'gap-5 p-6'
            }`}
          >
            <TrackArtwork
              track={activeArtistSummary.coverTrack}
              seed={`${activeArtistSummary.name}-${activeArtistSummary.coverTrack.album}`}
              size="lg"
              className={`shrink-0 !rounded-full border border-white/15 shadow-xl ${
                isLandscapePhone ? '!h-20 !w-20' : '!h-28 !w-28'
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#93C5FD]">
                Artista
              </p>
              <h2 className="mt-1 truncate text-2xl font-bold text-white sm:text-3xl">
                {activeArtistSummary.name}
              </h2>
              <p className="mt-1.5 text-xs text-[#9CA3AF]">
                {activeArtistSummary.albumCount}{' '}
                {activeArtistSummary.albumCount === 1 ? 'álbum' : 'álbumes'} ·{' '}
                {activeArtistSummary.trackCount}{' '}
                {activeArtistSummary.trackCount === 1 ? 'canción' : 'canciones'} ·{' '}
                {formatTotalDuration(activeArtistSummary.totalDurationMs)}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5 sm:justify-start">
                <OfflineDownloadButton tracks={activeArtistSummary.tracks} />
              </div>
            </div>
          </div>

          {/* Artist Discography (Albums Grid) */}
          {activeArtistSummary.albums.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Disc3 size={17} className="text-[#2B82FF]" />
                  <h3 className="text-base font-semibold tracking-tight text-white">
                    Discografía
                  </h3>
                  <span className="rounded-full border border-white/10 bg-[#0D1426] px-2 py-0.5 text-[11px] font-medium text-[#9CA3AF]">
                    {activeArtistSummary.albums.length}{' '}
                    {activeArtistSummary.albums.length === 1 ? 'álbum' : 'álbumes'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {activeArtistSummary.albums.map((album) => (
                  <div
                    key={album.name}
                    role="button"
                    tabIndex={0}
                    onClick={() => openAlbumView(album.name, activeArtistSummary.name, true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openAlbumView(album.name, activeArtistSummary.name, true);
                      }
                    }}
                    className="group relative flex cursor-pointer flex-col rounded-2xl border border-white/[0.08] bg-[#0D1426]/75 p-3 transition hover:border-[#0066FF]/50 hover:bg-[#121C36]"
                  >
                    <div className="relative mb-2.5 aspect-square w-full">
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
                        title={`Reproducir ${album.name}`}
                        aria-label={`Reproducir ${album.name}`}
                        className="absolute bottom-2 right-2 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-[#0066FF] text-white opacity-0 shadow-glow transition hover:scale-105 hover:bg-[#2B82FF] group-hover:translate-y-0 group-hover:opacity-100"
                      >
                        <Play size={15} className="ml-0.5 fill-current" />
                      </button>
                    </div>
                    <p className="truncate text-sm font-semibold text-white group-hover:text-[#93C5FD]">
                      {album.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                      {album.trackCount} {album.trackCount === 1 ? 'canción' : 'canciones'} ·{' '}
                      {formatTotalDuration(album.totalDurationMs)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="flex items-center justify-between pt-1">
            <h3 className="text-base font-semibold tracking-tight text-white">
              Todas las canciones
            </h3>
          </div>
        </div>
      )}

      {/* ALBUM DETAIL HEADER (when user clicked an album) */}
      {activeAlbumSummary && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {activeAlbumSummary.fromArtist ? (
              <>
                <button
                  type="button"
                  onClick={() => openArtistView(activeAlbumSummary.artist)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
                >
                  <ArrowLeft size={14} />
                  <span>Volver a {activeAlbumSummary.artist}</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateToMode('artist')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-transparent px-2.5 py-1.5 text-xs font-medium text-[#9CA3AF] transition hover:border-white/15 hover:text-white"
                >
                  <span>Todos los artistas</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => navigateToMode('album')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
              >
                <ArrowLeft size={14} />
                <span>Volver a Álbumes</span>
              </button>
            )}
          </div>

          <div
            className={`flex flex-col items-center rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#0066FF]/15 via-[#0D1426]/90 to-[#00FF66]/[0.06] text-center sm:flex-row sm:text-left ${
              isLandscapePhone ? 'flex-row gap-4 p-4 text-left' : 'gap-5 p-6'
            }`}
          >
            <TrackArtwork
              track={activeAlbumSummary.coverTrack}
              seed={`${activeAlbumSummary.artist}-${activeAlbumSummary.name}`}
              size="lg"
              className={`shrink-0 !rounded-2xl border border-white/15 shadow-xl ${
                isLandscapePhone ? '!h-20 !w-20' : '!h-28 !w-28'
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#93C5FD]">
                Álbum
              </p>
              <h2 className="mt-1 truncate text-2xl font-bold text-white sm:text-3xl">
                {activeAlbumSummary.name}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#9CA3AF] sm:justify-start">
                <button
                  type="button"
                  onClick={() => openArtistView(activeAlbumSummary.artist)}
                  className="font-semibold text-white transition hover:text-[#2B82FF] hover:underline"
                >
                  {activeAlbumSummary.artist}
                </button>
                <span>·</span>
                <span>
                  {activeAlbumSummary.trackCount}{' '}
                  {activeAlbumSummary.trackCount === 1 ? 'canción' : 'canciones'}
                </span>
                <span>·</span>
                <span>{formatTotalDuration(activeAlbumSummary.totalDurationMs)}</span>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5 sm:justify-start">
                <OfflineDownloadButton tracks={activeAlbumSummary.tracks} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Track table — ONLY shown in "Todas", "Sin conexión", OR inside a selected Artist/Album */}
      {!isCatalogView && (
        <TrackTable
          tracks={filteredTracks}
          sortField={sortField}
          sortOrder={sortOrder}
          onSortChange={handleSortChange}
          showTrackNumber={Boolean(activeAlbumSummary)}
          onSelectArtist={(artistName) => openArtistView(artistName)}
          onSelectAlbum={(albumName, artistName) =>
            openAlbumView(
              albumName,
              activeArtistSummary ? activeArtistSummary.name : artistName,
              Boolean(activeArtistSummary)
            )
          }
          onOpenNewPlaylist={(track) => openNewPlaylistModal(track)}
          emptyTitle={
            filterMode === 'offline'
              ? 'No tienes canciones guardadas sin conexión todavía'
              : searchQuery.trim()
                ? 'Sin resultados para tu búsqueda'
                : 'Tu biblioteca está vacía'
          }
          emptySubtitle={
            filterMode === 'offline'
              ? 'Pulsa "Guardar sin conexión" en cualquier álbum, artista o playlist, o reproduce tus canciones favoritas para guardarlas automáticamente.'
              : searchQuery.trim()
                ? 'Prueba con otro término o limpia el filtro.'
                : 'Conecta tu carpeta de Google Drive en Configuración o activa el Modo Demo en la barra lateral.'
          }
        />
      )}
    </div>
  );
};
