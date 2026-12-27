import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ChevronDown,
  Disc3,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import type { ViewportLayout } from '../../hooks/useViewportLayout';
import { getArtworkGradient, getArtworkPalette } from '../../utils/artwork';
import { useTrackArtworkUrl } from '../../utils/audioCache';
import { formatDuration, formatSeconds } from '../../utils/format';
import { TrackArtwork } from './TrackArtwork';

interface NowPlayingViewProps {
  open: boolean;
  layout?: ViewportLayout;
  onClose: () => void;
}

export const NowPlayingView: React.FC<NowPlayingViewProps> = ({
  open,
  layout = 'desktop',
  onClose,
}) => {
  const navigate = useNavigate();
  const { toggleFavorite } = useLibrary();
  const isLandscapePhone = layout === 'mobile-landscape';
  const {
    currentTrack,
    queue,
    currentIndex,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    volume,
    isMuted,
    shuffle,
    repeat,
    audioError,
    isCurrentTrackCached,
    togglePlay,
    nextTrack,
    prevTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setQueueOpen,
    jumpToQueueIndex,
    removeFromQueue,
    clearQueue,
  } = usePlayer();

  const coverUrl = useTrackArtworkUrl(open ? currentTrack : null, { fetchFromServer: true });
  const [coverImgFailed, setCoverImgFailed] = useState(false);
  const [desktopQueueVisible, setDesktopQueueVisible] = useState(true);

  const touchStartYRef = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  useEffect(() => {
    setCoverImgFailed(false);
  }, [coverUrl]);

  if (!open || !currentTrack) return null;

  const seed = `${currentTrack.artist}-${currentTrack.album}`;
  const palette = getArtworkPalette(seed);
  const gradient = getArtworkGradient(seed);
  const showRealCover = Boolean(coverUrl) && !coverImgFailed;

  const progressPercent =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const effectiveVolume = isMuted ? 0 : volume;
  const volumePercent = Math.round(effectiveVolume * 100);
  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  const upNext = queue
    .map((track, idx) => ({ track, idx }))
    .filter(({ idx }) => idx > currentIndex);
  const upNextCount = upNext.length;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.tagName === 'INPUT' || target?.closest('[data-no-swipe="true"]')) return;
    touchStartYRef.current = e.touches[0].clientY;
    setDragOffsetY(0);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null || e.touches.length !== 1) return;
    const delta = e.touches[0].clientY - touchStartYRef.current;
    if (delta > 0) {
      setDragOffsetY(Math.min(delta, 220));
    }
  };

  const handleTouchEnd = () => {
    if (dragOffsetY > 75) {
      setDragOffsetY(0);
      touchStartYRef.current = null;
      onClose();
      return;
    }
    setDragOffsetY(0);
    touchStartYRef.current = null;
  };

  const handleQueueToggle = () => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1280) {
      setDesktopQueueVisible((prev) => !prev);
    } else {
      setQueueOpen(true);
    }
  };

  const handleOpenArtist = () => {
    const artistName = currentTrack.artist || 'Artista desconocido';
    onClose();
    navigate(`/library?mode=artist&artist=${encodeURIComponent(artistName)}`);
  };

  const handleOpenAlbum = () => {
    const albumName = currentTrack.album || 'Sin álbum';
    const artistName = currentTrack.artist || 'Artista desconocido';
    const params = new URLSearchParams({ mode: 'album', album: albumName });
    if (albumName === 'Sin álbum') {
      params.set('artist', artistName);
    }
    onClose();
    navigate(`/library?${params.toString()}`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Reproduciendo ahora"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#050811] text-[#F3F4F6] transition-transform duration-150"
      style={{
        transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
      }}
    >
      {/* Atmospheric blurred album cover backdrop + saenz.pe ambient glow */}
      {showRealCover && coverUrl ? (
        <img
          src={coverUrl}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-3xl"
        />
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45"
          style={{
            background: `radial-gradient(ellipse at top, ${palette.via} 0%, #050811 70%)`,
          }}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_45%_at_20%_10%,rgba(0,102,255,0.16),transparent_68%),radial-gradient(ellipse_55%_45%_at_82%_88%,rgba(0,255,102,0.10),transparent_68%),linear-gradient(to_bottom,rgba(5,8,17,0.55)_0%,rgba(5,8,17,0.88)_65%,rgba(5,8,17,0.98)_100%)]"
      />

      {/* Foreground stage */}
      <div
        className={`relative z-10 flex h-full flex-col ${
          isLandscapePhone
            ? 'pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[calc(env(safe-area-inset-top)+0.45rem)] pb-[calc(env(safe-area-inset-bottom)+0.55rem)]'
            : 'px-5 pt-[calc(env(safe-area-inset-top)+0.85rem)] pb-[calc(env(safe-area-inset-bottom)+1.25rem)] sm:px-8 lg:px-12'
        }`}
      >
        {/* Top bar */}
        <header className="flex shrink-0 items-center justify-between gap-4">
          <button
            type="button"
            onClick={onClose}
            className={`inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0D1426]/80 text-xs font-semibold text-[#F3F4F6] backdrop-blur-md transition hover:border-[#0066FF]/60 hover:bg-[#121C36] active:scale-95 ${
              isLandscapePhone ? 'px-3 py-1.5' : 'gap-2 px-3.5 py-2'
            }`}
            aria-label="Minimizar reproductor"
          >
            <ChevronDown size={isLandscapePhone ? 16 : 18} />
            <span>Minimizar</span>
            {!isLandscapePhone && (
              <kbd className="hidden rounded border border-white/15 bg-[#050811] px-1.5 py-0.5 font-mono text-[10px] text-[#9CA3AF] md:inline-block">
                Esc
              </kbd>
            )}
          </button>

          <div className="min-w-0 text-center">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#93C5FD]">
              Reproduciendo ahora
            </p>
            {currentTrack.album && (
              <button
                type="button"
                onClick={handleOpenAlbum}
                title={`Ir al álbum ${currentTrack.album}`}
                className="mt-0.5 max-w-[220px] truncate text-xs font-medium text-zinc-200 transition hover:text-[#93C5FD] hover:underline sm:max-w-xs"
              >
                {currentTrack.album}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isCurrentTrackCached && (
              <span
                title="Reproduciendo desde caché local (0 KB de tráfico)"
                className="hidden items-center gap-1 rounded-full border border-[#00FF66]/35 bg-[#00FF66]/10 px-2.5 py-1 text-[11px] font-semibold text-[#00FF66] sm:inline-flex"
              >
                <Zap size={11} />
                <span>En caché</span>
              </span>
            )}

            <button
              type="button"
              onClick={handleQueueToggle}
              className={`inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0D1426]/80 text-xs font-semibold text-zinc-200 backdrop-blur-md transition hover:border-[#0066FF]/50 active:scale-95 ${
                isLandscapePhone ? 'px-3 py-1.5' : 'px-3.5 py-2'
              } ${
                !isLandscapePhone && desktopQueueVisible
                  ? 'xl:border-[#0066FF]/50 xl:bg-[#0066FF]/20 xl:text-[#93C5FD]'
                  : ''
              }`}
              aria-label="Ver cola de reproducción"
            >
              <ListMusic size={15} />
              <span className="hidden sm:inline">Cola</span>
              {upNextCount > 0 && (
                <span className="rounded-full bg-[#0066FF] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  {upNextCount > 99 ? '99+' : upNextCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Main Center Content: 2-column side-by-side in Landscape Phone (Apple Music / Spotify style), 1-col Portrait -> 2-col Desktop Stage */}
        <div
          className={`mx-auto flex min-h-0 w-full max-w-6xl flex-1 items-center justify-center ${
            isLandscapePhone ? 'gap-6 py-2' : 'gap-10 py-4 lg:py-6'
          }`}
        >
          {/* Left / Center Hero Player */}
          <div
            className={
              isLandscapePhone
                ? 'flex h-full w-full max-w-3xl flex-row items-center justify-center gap-6 px-2'
                : 'flex h-full w-full max-w-xl flex-col items-center justify-between gap-4 lg:justify-center lg:gap-6'
            }
          >
            {/* Large Album Cover */}
            <div
              className={
                isLandscapePhone
                  ? 'flex shrink-0 items-center justify-center'
                  : 'flex min-h-0 w-full flex-1 items-center justify-center lg:flex-initial'
              }
            >
              <div
                className={
                  isLandscapePhone
                    ? 'relative flex aspect-square h-[min(68dvh,236px)] w-[min(68dvh,236px)] items-center justify-center overflow-hidden rounded-2xl border border-white/15 shadow-[0_20px_48px_rgba(0,0,0,0.75)]'
                    : 'relative flex aspect-square w-full max-w-[300px] items-center justify-center overflow-hidden rounded-2xl border border-white/15 shadow-[0_28px_72px_rgba(0,0,0,0.75)] sm:max-w-[340px] lg:h-72 lg:w-72 xl:h-[380px] xl:w-[380px] xl:max-w-none'
                }
                style={showRealCover ? undefined : { background: gradient }}
              >
                {showRealCover && coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={`Portada de ${currentTrack.title}`}
                    onError={() => setCoverImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <>
                    <div
                      className="pointer-events-none absolute -right-1/4 -top-1/4 h-3/4 w-3/4 rounded-full opacity-40 blur-2xl"
                      style={{ backgroundColor: palette.accent }}
                    />
                    <Disc3
                      size={isLandscapePhone ? 84 : 118}
                      className={`relative z-10 text-white/85 drop-shadow-lg ${
                        isPlaying ? 'animate-spin' : ''
                      }`}
                      style={isPlaying ? { animationDuration: '6s' } : undefined}
                    />
                  </>
                )}

                {isCurrentTrackCached && (
                  <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full border border-[#00FF66]/40 bg-[#050811]/80 px-2.5 py-1 text-[10px] font-semibold text-[#00FF66] backdrop-blur-md sm:hidden">
                    <Zap size={10} />
                    <span>En caché</span>
                  </span>
                )}
              </div>
            </div>

            {/* Metadata + Controls Block */}
            <div
              className={
                isLandscapePhone
                  ? 'min-w-0 flex-1 max-w-md space-y-2.5'
                  : 'w-full space-y-4 lg:space-y-5'
              }
            >
              {/* Track Title, Artist, Album & Favorite */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h1
                      className={`truncate font-bold tracking-tight text-white ${
                        isLandscapePhone
                          ? 'text-lg sm:text-xl'
                          : 'text-xl sm:text-2xl xl:text-3xl'
                      }`}
                    >
                      {currentTrack.title}
                    </h1>
                    {currentTrack.isDemo && (
                      <span className="shrink-0 rounded bg-[#00FF66]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#00FF66]">
                        Demo
                      </span>
                    )}
                  </div>
                  <div
                    className={`mt-1 flex min-w-0 items-center gap-1.5 text-[#9CA3AF] ${
                      isLandscapePhone ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={handleOpenArtist}
                      title={`Ver artista ${currentTrack.artist || 'Artista desconocido'}`}
                      className="truncate text-left transition hover:text-white hover:underline"
                    >
                      {currentTrack.artist || 'Artista desconocido'}
                    </button>
                    {currentTrack.album && (
                      <>
                        <span className="shrink-0">·</span>
                        <button
                          type="button"
                          onClick={handleOpenAlbum}
                          title={`Ver álbum ${currentTrack.album}`}
                          className="truncate text-left transition hover:text-[#93C5FD] hover:underline"
                        >
                          {currentTrack.album}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void toggleFavorite(currentTrack.id)}
                  className={`shrink-0 rounded-full p-2.5 transition active:scale-95 ${
                    currentTrack.isFavorite
                      ? 'text-[#00FF66] hover:bg-[#00FF66]/10'
                      : 'text-[#9CA3AF] hover:bg-white/5 hover:text-white'
                  }`}
                  title={
                    currentTrack.isFavorite ? 'Quitar de favoritos (L)' : 'Añadir a favoritos (L)'
                  }
                  aria-label={
                    currentTrack.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'
                  }
                >
                  <Heart size={24} className={currentTrack.isFavorite ? 'fill-[#00FF66]' : ''} />
                </button>
              </div>

              {audioError && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  <AlertCircle size={15} className="shrink-0 text-rose-400" />
                  <span>{audioError}</span>
                </div>
              )}

              {/* Interactive Lightsaber Scrub Bar */}
              <div className="group">
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(currentTime, duration || 1)}
                  disabled={duration <= 0}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="Progreso de reproducción"
                  className="bm-slider h-6 w-full"
                  style={{
                    background: `linear-gradient(to right, #0066FF 0%, #00FF66 ${progressPercent}%, #1E2D52 ${progressPercent}%, #1E2D52 100%)`,
                    backgroundSize: '100% 5px',
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'center',
                  }}
                />
                <div className="mt-0.5 flex items-center justify-between font-mono text-xs tabular-nums text-[#9CA3AF]">
                  <span>{formatSeconds(currentTime)}</span>
                  <span>{duration > 0 ? formatSeconds(duration) : '--:--'}</span>
                </div>
              </div>

              {/* Primary Transport Controls */}
              <div
                className={`flex items-center ${
                  isLandscapePhone
                    ? 'justify-between px-1'
                    : 'justify-between px-2 sm:justify-center sm:gap-7'
                }`}
              >
                <button
                  type="button"
                  onClick={toggleShuffle}
                  className={`relative rounded-full p-2 transition active:scale-95 ${
                    shuffle ? 'text-[#00FF66]' : 'text-[#9CA3AF] hover:text-white'
                  }`}
                  title="Aleatorio (S)"
                  aria-label="Alternar modo aleatorio"
                >
                  <Shuffle size={isLandscapePhone ? 18 : 20} />
                  {shuffle && (
                    <span className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[#00FF66]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={prevTrack}
                  className="rounded-full p-2 text-white transition hover:text-[#93C5FD] active:scale-90"
                  title="Anterior (P)"
                  aria-label="Pista anterior"
                >
                  <SkipBack size={isLandscapePhone ? 24 : 28} className="fill-current" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  className={`flex items-center justify-center rounded-full bg-[#0066FF] text-white shadow-[0_0_32px_rgba(0,102,255,0.55)] transition hover:scale-105 hover:bg-[#2B82FF] active:scale-95 ${
                    isLandscapePhone ? 'h-12 w-12' : 'h-16 w-16'
                  }`}
                  title={isPlaying ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'}
                  aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                >
                  {isBuffering ? (
                    <Loader2 size={isLandscapePhone ? 22 : 26} className="animate-spin" />
                  ) : isPlaying ? (
                    <Pause size={isLandscapePhone ? 22 : 28} className="fill-current" />
                  ) : (
                    <Play size={isLandscapePhone ? 22 : 28} className="ml-0.5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={nextTrack}
                  className="rounded-full p-2 text-white transition hover:text-[#93C5FD] active:scale-90"
                  title="Siguiente (N)"
                  aria-label="Siguiente pista"
                >
                  <SkipForward size={isLandscapePhone ? 24 : 28} className="fill-current" />
                </button>

                <button
                  type="button"
                  onClick={cycleRepeat}
                  className={`relative rounded-full p-2 transition active:scale-95 ${
                    repeat !== 'off' ? 'text-[#00FF66]' : 'text-[#9CA3AF] hover:text-white'
                  }`}
                  title="Cambiar repetición (R)"
                  aria-label="Cambiar modo de repetición"
                >
                  {repeat === 'one' ? (
                    <Repeat1 size={isLandscapePhone ? 18 : 20} />
                  ) : (
                    <Repeat size={isLandscapePhone ? 18 : 20} />
                  )}
                  {repeat !== 'off' && (
                    <span className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[#00FF66]" />
                  )}
                </button>
              </div>

              {/* Desktop Volume Bar (hidden in compact landscape phone so controls breathe) */}
              {!isLandscapePhone && (
                <div className="hidden items-center justify-center gap-3 pt-1 md:flex">
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="rounded-full p-1.5 text-[#9CA3AF] transition hover:text-white"
                    title={isMuted ? 'Activar sonido (M)' : 'Silenciar (M)'}
                    aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
                  >
                    <VolumeIcon size={18} />
                  </button>
                  <div className="group flex w-44 items-center">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={effectiveVolume}
                      onChange={(e) => setVolume(Number(e.target.value))}
                      aria-label="Volumen"
                      className="bm-slider h-4 w-full"
                      style={{
                        background: `linear-gradient(to right, #0066FF 0%, #00FF66 ${volumePercent}%, #1E2D52 ${volumePercent}%, #1E2D52 100%)`,
                        backgroundSize: '100% 4px',
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: 'center',
                      }}
                    />
                  </div>
                  <span className="w-9 font-mono text-[11px] tabular-nums text-[#9CA3AF]">
                    {volumePercent}%
                  </span>
                </div>
              )}

              {/* Portrait Mobile / Tablet Queue Button (in landscape phone Queue is already in the top header) */}
              {!isLandscapePhone && (
                <div className="flex justify-center pt-1 xl:hidden">
                  <button
                    type="button"
                    onClick={() => setQueueOpen(true)}
                    className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426]/85 px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#0066FF]/50 active:scale-95"
                  >
                    <ListMusic size={15} className="text-[#2B82FF]" />
                    <span>
                      Cola de reproducción{upNextCount > 0 ? ` (${upNextCount})` : ''}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Desktop Right-Hand Glassmorphic "A continuación" Queue Panel */}
          {desktopQueueVisible && (
            <aside
              data-no-swipe="true"
              className="hidden h-[560px] max-h-[74vh] w-96 shrink-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#0D1426]/75 shadow-panel backdrop-blur-xl xl:flex"
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
                <div className="flex items-center gap-2">
                  <ListMusic size={16} className="text-[#2B82FF]" />
                  <h2 className="text-sm font-semibold text-white">
                    A continuación ({upNextCount})
                  </h2>
                </div>
                {queue.length > 1 && (
                  <button
                    type="button"
                    onClick={clearQueue}
                    className="rounded-lg px-2 py-1 text-xs font-medium text-[#9CA3AF] transition hover:bg-white/5 hover:text-rose-400"
                  >
                    Limpiar
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-3">
                {upNext.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <ListMusic size={26} className="mb-2 text-zinc-600" />
                    <p className="text-xs font-medium text-zinc-300">
                      No hay más canciones en cola
                    </p>
                    <p className="mt-1 text-[11px] text-[#9CA3AF]">
                      Minimiza para añadir más pistas o reproducir una playlist completa.
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {upNext.map(({ track, idx }) => (
                      <li
                        key={`${track.id}-${idx}`}
                        className="group flex items-center gap-3 rounded-xl p-2 transition hover:bg-[#121C36]/90"
                      >
                        <button
                          type="button"
                          onClick={() => jumpToQueueIndex(idx)}
                          className="relative flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <div className="relative">
                            <TrackArtwork track={track} size="xs" />
                            <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/60 opacity-0 transition group-hover:opacity-100">
                              <Play size={13} className="fill-white text-white" />
                            </div>
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-zinc-100 group-hover:text-white">
                              {track.title}
                            </p>
                            <p className="truncate text-[11px] text-[#9CA3AF]">{track.artist}</p>
                          </div>
                        </button>

                        <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                          {formatDuration(track.durationMs)}
                        </span>

                        <button
                          type="button"
                          onClick={() => removeFromQueue(idx)}
                          className="rounded p-1 text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-rose-400 group-hover:opacity-100"
                          title="Quitar de la cola"
                          aria-label="Quitar de la cola"
                        >
                          <Trash2 size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
};
