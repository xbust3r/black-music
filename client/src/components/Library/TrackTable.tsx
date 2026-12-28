import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Clock3, Disc3, Download, Heart, Loader2, Pause, Play, Trash2, Zap } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { usePlayer } from '../../context/PlayerContext';
import type { SortOrder, Track, TrackSortField } from '../../types/api';
import {
  fetchAndCacheTrack,
  isAudioCacheEnabled,
  MAX_SINGLE_TRACK_CACHE_BYTES,
  setAudioCacheEnabled,
} from '../../utils/audioCache';
import { formatDuration, formatRelativeTime } from '../../utils/format';
import { getTrackPosition } from '../../utils/trackOrder';
import { TrackArtwork } from '../Player/TrackArtwork';
import { AddToPlaylistMenu } from './AddToPlaylistMenu';

interface TrackTableProps {
  tracks: Track[];
  sortField?: TrackSortField;
  sortOrder?: SortOrder;
  onSortChange?: (field: TrackSortField) => void;
  showPlays?: boolean;
  showTrackNumber?: boolean;
  playedAtMap?: Record<string, string>;
  onRemoveFromPlaylist?: (trackId: string) => void;
  onRemoveFromCache?: (track: Track) => void;
  onOpenNewPlaylist?: (track: Track) => void;
  onSelectArtist?: (artist: string) => void;
  onSelectAlbum?: (album: string, artist: string) => void;
  emptyTitle?: string;
  emptySubtitle?: string;
}

export const TrackTable: React.FC<TrackTableProps> = ({
  tracks,
  sortField,
  sortOrder,
  onSortChange,
  showPlays = true,
  showTrackNumber = false,
  playedAtMap,
  onRemoveFromPlaylist,
  onRemoveFromCache,
  onOpenNewPlaylist,
  onSelectArtist,
  onSelectAlbum,
  emptyTitle = 'No hay pistas para mostrar',
  emptySubtitle = 'Sincroniza una carpeta de Google Drive o prueba el Modo Demo.',
}) => {
  const navigate = useNavigate();
  const { toggleFavorite, showToast } = useLibrary();
  const { offlineMode } = useOwnerAuth();
  const { currentTrack, isPlaying, cachedTrackIds, playTrack, togglePlay } = usePlayer();
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(() => new Set());

  const trackPositions = useMemo(
    () => (showTrackNumber ? tracks.map((t) => getTrackPosition(t)) : []),
    [showTrackNumber, tracks]
  );

  const hasMultipleDiscs = useMemo(() => {
    if (!showTrackNumber || sortField !== 'trackNumber' || trackPositions.length === 0) {
      return false;
    }
    const discs = new Set(trackPositions.map((p) => p.discNumber ?? 1));
    return discs.size > 1;
  }, [showTrackNumber, sortField, trackPositions]);

  const handleArtistClick = (artistName: string) => {
    const normalized = artistName || 'Artista desconocido';
    if (onSelectArtist) {
      onSelectArtist(normalized);
      return;
    }
    navigate(`/library?mode=artist&artist=${encodeURIComponent(normalized)}`);
  };

  const handleAlbumClick = (albumName: string, artistName: string) => {
    const normalizedAlbum = albumName || 'Sin álbum';
    const normalizedArtist = artistName || 'Artista desconocido';
    if (onSelectAlbum) {
      onSelectAlbum(normalizedAlbum, normalizedArtist);
      return;
    }
    const params = new URLSearchParams({ mode: 'album', album: normalizedAlbum });
    if (normalizedAlbum === 'Sin álbum') {
      params.set('artist', normalizedArtist);
    }
    navigate(`/library?${params.toString()}`);
  };

  const handleDownloadTrack = async (track: Track) => {
    if (downloadingIds.has(track.id) || offlineMode) return;
    if (!isAudioCacheEnabled()) {
      setAudioCacheEnabled(true);
    }
    setDownloadingIds((prev) => new Set(prev).add(track.id));
    try {
      const res = await fetchAndCacheTrack(track);
      if (res) {
        showToast(`"${track.title}" guardada sin conexión.`, 'success');
      } else {
        showToast(`No se pudo guardar "${track.title}" en caché local.`, 'error');
      }
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev);
        next.delete(track.id);
        return next;
      });
    }
  };

  const renderSortIcon = (field: TrackSortField) => {
    if (!onSortChange || sortField !== field) return null;
    return sortOrder === 'asc' ? (
      <ArrowUp size={13} className="text-[#2B82FF]" />
    ) : (
      <ArrowDown size={13} className="text-[#2B82FF]" />
    );
  };

  if (tracks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0D1426]/65 px-6 py-16 text-center">
        <p className="text-base font-semibold text-zinc-200">{emptyTitle}</p>
        <p className="mt-1.5 max-w-md text-sm text-[#9CA3AF]">{emptySubtitle}</p>
      </div>
    );
  }

  return (
    <div className="overflow-visible rounded-2xl border border-white/[0.08] bg-[#0D1426]/75 backdrop-blur-sm">
      {/* Header row */}
      <div className="grid grid-cols-[36px_minmax(0,1fr)_auto_36px] items-center gap-2.5 border-b border-white/[0.08] px-3 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF] sm:grid-cols-[40px_minmax(0,2.2fr)_minmax(0,1.2fr)_88px_40px] sm:gap-3 sm:px-4 lg:grid-cols-[40px_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(100px,0.7fr)_96px_40px]">
        {onSortChange && showTrackNumber ? (
          <button
            type="button"
            onClick={() => onSortChange('trackNumber')}
            title="Ordenar por número de pista"
            className="flex items-center justify-center gap-0.5 transition hover:text-zinc-200"
          >
            <span>#</span>
            {renderSortIcon('trackNumber')}
          </button>
        ) : (
          <span className="text-center">#</span>
        )}

        <button
          type="button"
          disabled={!onSortChange}
          onClick={() => onSortChange?.('title')}
          className="flex items-center gap-1.5 text-left transition hover:text-zinc-200 disabled:cursor-default disabled:hover:text-zinc-500"
        >
          <span>Título</span>
          {renderSortIcon('title')}
        </button>

        <button
          type="button"
          disabled={!onSortChange}
          onClick={() => onSortChange?.('album')}
          className="hidden items-center gap-1.5 text-left transition hover:text-zinc-200 disabled:cursor-default disabled:hover:text-zinc-500 sm:flex"
        >
          <span>Álbum</span>
          {renderSortIcon('album')}
        </button>

        <div className="hidden lg:flex">
          {playedAtMap ? (
            <span>Escuchado</span>
          ) : showPlays ? (
            <button
              type="button"
              disabled={!onSortChange}
              onClick={() => onSortChange?.('playCount')}
              className="flex items-center gap-1.5 text-left transition hover:text-zinc-200 disabled:cursor-default disabled:hover:text-zinc-500"
            >
              <span>Repr.</span>
              {renderSortIcon('playCount')}
            </button>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-4 pr-1">
          <Clock3 size={14} aria-label="Duración" />
        </div>
        <span />
      </div>

      {/* Track rows */}
      <div className="divide-y divide-white/[0.03]">
        {tracks.map((track, idx) => {
          const isActive = currentTrack?.id === track.id;
          const isRowPlaying = isActive && isPlaying;
          const isCached = !track.isDemo && cachedTrackIds.has(track.id);
          const isDownloading = downloadingIds.has(track.id);
          const canDownloadOffline =
            !offlineMode &&
            !isCached &&
            !track.isDemo &&
            !track.id.startsWith('demo-') &&
            !track.streamUrl.startsWith('blob:') &&
            (track.sizeBytes === 0 || track.sizeBytes <= MAX_SINGLE_TRACK_CACHE_BYTES);
          const isUnavailableOffline = offlineMode && !isCached && !track.isDemo;
          const playedAt = playedAtMap?.[track.id];
          const trackPos = showTrackNumber ? trackPositions[idx] : undefined;
          const displayNumber =
            showTrackNumber && trackPos?.trackNumber !== null && trackPos?.trackNumber !== undefined
              ? trackPos.trackNumber
              : idx + 1;
          const currentDisc = trackPos?.discNumber ?? 1;
          const prevDisc = idx > 0 ? (trackPositions[idx - 1]?.discNumber ?? 1) : null;
          const showDiscDivider = hasMultipleDiscs && (idx === 0 || currentDisc !== prevDisc);

          const handleRowPlay = () => {
            if (isActive) {
              togglePlay();
            } else {
              playTrack(track, tracks);
            }
          };

          return (
            <React.Fragment key={`${track.id}-${idx}`}>
              {showDiscDivider && (
                <div className="flex items-center gap-2 bg-[#050811]/55 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#93C5FD]">
                  <Disc3 size={13} className="text-[#2B82FF]" />
                  <span>Disco {currentDisc}</span>
                </div>
              )}
              <div
                onDoubleClick={handleRowPlay}
                className={`group grid grid-cols-[36px_minmax(0,1fr)_auto_36px] items-center gap-2.5 px-3 py-2.5 transition sm:grid-cols-[40px_minmax(0,2.2fr)_minmax(0,1.2fr)_88px_40px] sm:gap-3 sm:px-4 lg:grid-cols-[40px_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(100px,0.7fr)_96px_40px] ${
                  isActive ? 'bg-[#0066FF]/[0.14]' : 'hover:bg-[#121C36]/85'
                } ${isUnavailableOffline ? 'opacity-45' : ''}`}
              >
              {/* Index / Play button */}
              <div className="flex items-center justify-center">
                <button
                  type="button"
                  onClick={handleRowPlay}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#9CA3AF] transition hover:text-white"
                  aria-label={isRowPlaying ? `Pausar ${track.title}` : `Reproducir ${track.title}`}
                >
                  {isRowPlaying ? (
                    <>
                      <div className="flex items-end gap-[2px] group-hover:hidden">
                        <span className="h-3 w-[2.5px] rounded-full bg-[#0066FF] animate-eq-1" />
                        <span className="h-3 w-[2.5px] rounded-full bg-[#00FF66] animate-eq-2" />
                        <span className="h-3 w-[2.5px] rounded-full bg-[#2B82FF] animate-eq-3" />
                      </div>
                      <Pause size={15} className="hidden fill-[#2B82FF] text-[#2B82FF] group-hover:block" />
                    </>
                  ) : (
                    <>
                      <span
                        className={`font-mono text-xs tabular-nums group-hover:hidden ${
                          isActive ? 'text-[#2B82FF] font-semibold' : 'text-[#9CA3AF]'
                        }`}
                      >
                        {displayNumber}
                      </span>
                      <Play
                        size={15}
                        className={`hidden fill-current group-hover:block ${
                          isActive ? 'text-[#2B82FF]' : 'text-white'
                        }`}
                      />
                    </>
                  )}
                </button>
              </div>

              {/* Artwork + Title + Artist */}
              <div className="flex min-w-0 items-center gap-3">
                <TrackArtwork
                  track={track}
                  size="sm"
                  isPlaying={isRowPlaying}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRowPlay}
                      className={`block min-w-0 truncate text-left text-sm font-medium transition ${
                        isActive ? 'text-[#93C5FD]' : 'text-[#F3F4F6] group-hover:text-white'
                      }`}
                    >
                      {track.title}
                    </button>
                    {isCached ? (
                      <span
                        title="En caché local (0 KB de tráfico)"
                        aria-label="En caché local"
                        className="inline-flex shrink-0 items-center gap-1 text-[#00FF66]/85"
                      >
                        <Zap size={12} className="fill-[#00FF66]/25" />
                        {onRemoveFromCache && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveFromCache(track);
                            }}
                            title="Quitar del caché local"
                            aria-label={`Quitar ${track.title} del caché local`}
                            className="rounded p-0.5 text-[#9CA3AF] transition hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </span>
                    ) : canDownloadOffline ? (
                      <button
                        type="button"
                        disabled={isDownloading}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadTrack(track);
                        }}
                        title="Descargar sin conexión"
                        aria-label={`Descargar ${track.title} sin conexión`}
                        className={`inline-flex shrink-0 items-center rounded p-0.5 transition ${
                          isDownloading
                            ? 'text-[#2B82FF]'
                            : 'text-[#9CA3AF] hover:text-[#00FF66] sm:opacity-0 sm:group-hover:opacity-100'
                        }`}
                      >
                        {isDownloading ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Download size={12} />
                        )}
                      </button>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 items-center gap-1 text-xs text-[#9CA3AF]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleArtistClick(track.artist);
                      }}
                      title={`Ver artista ${track.artist || 'Artista desconocido'}`}
                      className="truncate text-left transition hover:text-white hover:underline"
                    >
                      {track.artist || 'Artista desconocido'}
                    </button>
                    {track.album && (
                      <>
                        <span className="shrink-0 sm:hidden">·</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAlbumClick(track.album, track.artist);
                          }}
                          title={`Ver álbum ${track.album}`}
                          className="truncate text-left transition hover:text-[#93C5FD] hover:underline sm:hidden"
                        >
                          {track.album}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Album */}
              <div className="hidden min-w-0 sm:block">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAlbumClick(track.album, track.artist);
                  }}
                  title={`Ver álbum ${track.album || 'Sin álbum'}`}
                  className="block max-w-full truncate text-left text-xs text-zinc-400 transition hover:text-[#93C5FD] hover:underline"
                >
                  {track.album || 'Sin álbum'}
                </button>
              </div>

              {/* Plays or PlayedAt */}
              <div className="hidden lg:block">
                {playedAt ? (
                  <span className="text-xs text-zinc-400">{formatRelativeTime(playedAt)}</span>
                ) : showPlays ? (
                  <span className="font-mono text-xs tabular-nums text-zinc-500">
                    {track.playCount}
                  </span>
                ) : null}
              </div>

              {/* Favorite + Duration */}
              <div className="flex items-center justify-end gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleFavorite(track.id);
                  }}
                  className={`rounded-full p-1 transition ${
                    track.isFavorite
                      ? 'text-[#00FF66]'
                      : 'text-[#9CA3AF] hover:text-white sm:opacity-0 sm:group-hover:opacity-100'
                  }`}
                  aria-label={track.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                  title={track.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                >
                  <Heart size={15} className={track.isFavorite ? 'fill-[#00FF66]' : ''} />
                </button>

                <span className="w-10 text-right font-mono text-xs tabular-nums text-zinc-400 sm:w-11">
                  {formatDuration(track.durationMs)}
                </span>
              </div>

              {/* Action menu */}
              <div className="flex justify-end">
                <AddToPlaylistMenu
                  track={track}
                  onRemoveFromPlaylist={
                    onRemoveFromPlaylist ? () => onRemoveFromPlaylist(track.id) : undefined
                  }
                  onOpenNewPlaylist={onOpenNewPlaylist}
                />
              </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
