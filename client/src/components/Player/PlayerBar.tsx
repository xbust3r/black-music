import React from 'react';
import {
  AlertCircle,
  Heart,
  HelpCircle,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import type { ViewportLayout } from '../../hooks/useViewportLayout';
import { formatSeconds } from '../../utils/format';
import { TrackArtwork } from './TrackArtwork';

interface PlayerBarProps {
  layout?: ViewportLayout;
  onOpenNowPlaying?: () => void;
  onOpenShortcuts?: () => void;
}

export const PlayerBar: React.FC<PlayerBarProps> = ({
  layout = 'desktop',
  onOpenNowPlaying,
  onOpenShortcuts,
}) => {
  const { toggleFavorite } = useLibrary();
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
    queueOpen,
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
  } = usePlayer();

  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const effectiveVolume = isMuted ? 0 : volume;
  const volumePercent = Math.round(effectiveVolume * 100);
  const upNextCount = Math.max(0, queue.length - Math.max(0, currentIndex + 1));

  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  if (layout === 'mobile-portrait') {
    if (!currentTrack) return null;

    return (
      /* Apple Music / Spotify Portrait Mini-Player docked right above Bottom Nav */
      <div
        className="fixed inset-x-2 z-30"
        style={{ bottom: 'calc(4.35rem + env(safe-area-inset-bottom))' }}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => onOpenNowPlaying?.()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenNowPlaying?.();
            }
          }}
          aria-label={`Abrir reproductor de ${currentTrack.title}`}
          className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0D1426]/95 shadow-[0_12px_32px_rgba(0,0,0,0.7)] backdrop-blur-xl transition active:scale-[0.99]"
        >
          {/* Crisp 2px Saenz blue-to-green progress bar along top edge */}
          <div className="h-[2px] w-full bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-[#0066FF] to-[#00FF66] transition-[width] duration-150"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="flex items-center gap-2.5 px-3 py-2">
            <TrackArtwork
              track={currentTrack}
              fetchFromServer
              size="sm"
              isPlaying={isPlaying}
            />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-sm font-semibold text-white">{currentTrack.title}</p>
                {isCurrentTrackCached && (
                  <span
                    title="Reproduciendo desde caché local (0 KB de tráfico)"
                    className="inline-flex shrink-0 items-center text-[#00FF66]"
                  >
                    <Zap size={10} />
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-[#9CA3AF]">
                {audioError ? (
                  <span className="text-rose-400">{audioError}</span>
                ) : (
                  currentTrack.artist
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void toggleFavorite(currentTrack.id);
              }}
              className={`shrink-0 rounded-full p-1.5 transition ${
                currentTrack.isFavorite ? 'text-[#00FF66]' : 'text-[#9CA3AF] hover:text-white'
              }`}
              aria-label={currentTrack.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            >
              <Heart size={17} className={currentTrack.isFavorite ? 'fill-[#00FF66]' : ''} />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0066FF] text-white shadow-glow transition hover:bg-[#2B82FF] active:scale-95"
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isBuffering ? (
                <Loader2 size={16} className="animate-spin" />
              ) : isPlaying ? (
                <Pause size={16} className="fill-current" />
              ) : (
                <Play size={16} className="ml-0.5 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                nextTrack();
              }}
              className="shrink-0 rounded-full p-1.5 text-zinc-200 transition hover:text-white active:scale-90"
              aria-label="Siguiente pista"
            >
              <SkipForward size={18} className="fill-current" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (layout === 'mobile-landscape') {
    if (!currentTrack) return null;

    return (
      /* Apple Music / Spotify-inspired Compact Landscape Bottom Player Bar (56px, zero content overlap) */
      <footer className="shrink-0 border-t border-white/[0.08] bg-[#080D1B]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
        <div className="h-[2px] w-full bg-white/10">
          <div
            className="h-full bg-gradient-to-r from-[#0066FF] to-[#00FF66] transition-[width] duration-150"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
        <div className="flex h-14 items-center justify-between gap-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
          {/* Left: Track info (opens 2-column landscape NowPlayingView) */}
          <button
            type="button"
            onClick={() => onOpenNowPlaying?.()}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-left transition hover:bg-white/[0.04]"
            aria-label={`Abrir reproductor de ${currentTrack.title}`}
          >
            <TrackArtwork
              track={currentTrack}
              fetchFromServer
              size="sm"
              isPlaying={isPlaying}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-xs font-semibold text-white">{currentTrack.title}</p>
                {isCurrentTrackCached && (
                  <Zap size={10} className="shrink-0 text-[#00FF66]" />
                )}
              </div>
              <p className="truncate text-[11px] text-[#9CA3AF]">
                {audioError ? (
                  <span className="text-rose-400">{audioError}</span>
                ) : (
                  currentTrack.artist
                )}
              </p>
            </div>
          </button>

          {/* Center: Compact transport controls + time */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={prevTrack}
              className="rounded-full p-1.5 text-zinc-200 transition hover:text-white active:scale-90"
              aria-label="Pista anterior"
            >
              <SkipBack size={17} className="fill-current" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0066FF] text-white shadow-glow transition hover:bg-[#2B82FF] active:scale-95"
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isBuffering ? (
                <Loader2 size={15} className="animate-spin" />
              ) : isPlaying ? (
                <Pause size={15} className="fill-current" />
              ) : (
                <Play size={15} className="ml-0.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={nextTrack}
              className="rounded-full p-1.5 text-zinc-200 transition hover:text-white active:scale-90"
              aria-label="Siguiente pista"
            >
              <SkipForward size={17} className="fill-current" />
            </button>
            <span className="ml-1 hidden font-mono text-[11px] tabular-nums text-[#9CA3AF] sm:inline">
              {formatSeconds(currentTime)} / {duration > 0 ? formatSeconds(duration) : '--:--'}
            </span>
          </div>

          {/* Right: Favorite + Queue + Expand */}
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void toggleFavorite(currentTrack.id)}
              className={`rounded-full p-1.5 transition ${
                currentTrack.isFavorite ? 'text-[#00FF66]' : 'text-[#9CA3AF] hover:text-white'
              }`}
              aria-label={currentTrack.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            >
              <Heart size={16} className={currentTrack.isFavorite ? 'fill-[#00FF66]' : ''} />
            </button>

            <button
              type="button"
              onClick={() => setQueueOpen(!queueOpen)}
              className={`relative flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                queueOpen
                  ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                  : 'text-[#9CA3AF] hover:bg-white/5 hover:text-white'
              }`}
              aria-label="Abrir cola de reproducción"
            >
              <ListMusic size={16} />
              {upNextCount > 0 && (
                <span className="rounded-full bg-[#0066FF]/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#93C5FD]">
                  {upNextCount}
                </span>
              )}
            </button>

            {onOpenNowPlaying && (
              <button
                type="button"
                onClick={onOpenNowPlaying}
                className="rounded-lg p-1.5 text-[#9CA3AF] transition hover:bg-white/5 hover:text-[#93C5FD]"
                aria-label="Abrir reproductor en pantalla completa"
              >
                <Maximize2 size={15} />
              </button>
            )}
          </div>
        </div>
      </footer>
    );
  }

  return (
      /* Desktop / Large Tablet Full 3-Column Bottom PlayerBar */
      <footer className="h-[88px] shrink-0 border-t border-white/[0.08] bg-[#080D1B]/95 px-4 backdrop-blur-xl">
        <div className="grid h-full grid-cols-[minmax(180px,1fr)_minmax(240px,520px)_minmax(180px,1fr)] items-center gap-3 lg:gap-4">
          {/* Left: Track info (clicking cover or title opens full-screen NowPlayingView) */}
          <div className="flex min-w-0 items-center gap-3">
            {currentTrack ? (
              <>
                <button
                  type="button"
                  onClick={() => onOpenNowPlaying?.()}
                  title="Ver en pantalla completa"
                  aria-label={`Abrir pantalla completa de ${currentTrack.title}`}
                  className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left transition hover:bg-white/[0.04] p-1 -ml-1"
                >
                  <TrackArtwork
                    track={currentTrack}
                    fetchFromServer
                    size="md"
                    isPlaying={isPlaying}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-white group-hover:text-[#93C5FD] transition">
                        {currentTrack.title}
                      </p>
                      {currentTrack.isDemo ? (
                        <span className="shrink-0 rounded bg-[#00FF66]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#00FF66]">
                          Demo
                        </span>
                      ) : isCurrentTrackCached ? (
                        <span
                          title="Reproduciendo desde caché local (0 KB de tráfico)"
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-[#00FF66]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#00FF66]"
                        >
                          <Zap size={10} />
                          <span>En caché</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-[#9CA3AF]">
                      {currentTrack.artist}
                      {currentTrack.album ? ` · ${currentTrack.album}` : ''}
                    </p>
                    {audioError && (
                      <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-rose-400">
                        <AlertCircle size={12} className="shrink-0" />
                        <span className="truncate">{audioError}</span>
                      </p>
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void toggleFavorite(currentTrack.id)}
                  className={`shrink-0 rounded-full p-2 transition ${
                    currentTrack.isFavorite
                      ? 'text-[#00FF66] hover:bg-[#00FF66]/10'
                      : 'text-[#9CA3AF] hover:bg-white/5 hover:text-white'
                  }`}
                  title={currentTrack.isFavorite ? 'Quitar de favoritos (L)' : 'Añadir a favoritos (L)'}
                  aria-label={currentTrack.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                >
                  <Heart size={18} className={currentTrack.isFavorite ? 'fill-[#00FF66]' : ''} />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-3 text-zinc-500">
                <div className="h-14 w-14 rounded-lg border border-white/[0.08] bg-[#0D1426]" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#9CA3AF]">Nada en reproducción</p>
                  <p className="text-xs text-zinc-500">
                    Elige una pista de tu biblioteca o activa el Modo Demo
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Center: Playback controls + seek bar */}
          <div className="flex flex-col items-center justify-center gap-1.5">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={toggleShuffle}
                className={`relative rounded-full p-1.5 transition ${
                  shuffle ? 'text-[#00FF66]' : 'text-[#9CA3AF] hover:text-white'
                }`}
                title="Aleatorio (S)"
                aria-label="Alternar modo aleatorio"
              >
                <Shuffle size={16} />
                {shuffle && (
                  <span className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[#00FF66]" />
                )}
              </button>

              <button
                type="button"
                onClick={prevTrack}
                disabled={!currentTrack}
                className="rounded-full p-1.5 text-zinc-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                title="Anterior (P / Shift+←)"
                aria-label="Pista anterior"
              >
                <SkipBack size={19} className="fill-current" />
              </button>

              <button
                type="button"
                onClick={togglePlay}
                disabled={!currentTrack}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0066FF] text-white shadow-glow transition hover:scale-105 hover:bg-[#2B82FF] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                title={isPlaying ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'}
                aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
              >
                {isBuffering ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : isPlaying ? (
                  <Pause size={18} className="fill-current" />
                ) : (
                  <Play size={18} className="ml-0.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={nextTrack}
                disabled={!currentTrack}
                className="rounded-full p-1.5 text-zinc-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                title="Siguiente (N / Shift+→)"
                aria-label="Siguiente pista"
              >
                <SkipForward size={19} className="fill-current" />
              </button>

              <button
                type="button"
                onClick={cycleRepeat}
                className={`relative rounded-full p-1.5 transition ${
                  repeat !== 'off' ? 'text-[#00FF66]' : 'text-[#9CA3AF] hover:text-white'
                }`}
                title={
                  repeat === 'off'
                    ? 'Repetir: desactivado (R)'
                    : repeat === 'all'
                      ? 'Repetir: lista completa (R)'
                      : 'Repetir: una canción (R)'
                }
                aria-label="Cambiar modo de repetición"
              >
                {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
                {repeat !== 'off' && (
                  <span className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[#00FF66]" />
                )}
              </button>
            </div>

            <div className="flex w-full items-center gap-2.5">
              <span className="w-10 text-right font-mono text-[11px] tabular-nums text-[#9CA3AF]">
                {formatSeconds(currentTime)}
              </span>
              <div className="group relative flex flex-1 items-center">
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(currentTime, duration || 1)}
                  disabled={!currentTrack || duration <= 0}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="Progreso de reproducción"
                  className="bm-slider h-4 w-full disabled:cursor-not-allowed"
                  style={{
                    background: `linear-gradient(to right, #0066FF 0%, #00FF66 ${progressPercent}%, #1E2D52 ${progressPercent}%, #1E2D52 100%)`,
                    backgroundSize: '100% 4px',
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'center',
                  }}
                />
              </div>
              <span className="w-10 font-mono text-[11px] tabular-nums text-[#9CA3AF]">
                {duration > 0 ? formatSeconds(duration) : '--:--'}
              </span>
            </div>
          </div>

          {/* Right: Expand + Shortcuts (?) + Queue + Volume */}
          <div className="flex items-center justify-end gap-2">
            {currentTrack && onOpenNowPlaying && (
              <button
                type="button"
                onClick={onOpenNowPlaying}
                className="rounded-lg p-1.5 text-[#9CA3AF] transition hover:bg-white/5 hover:text-[#93C5FD]"
                title="Ver en grande"
                aria-label="Abrir reproductor en pantalla completa"
              >
                <Maximize2 size={16} />
              </button>
            )}

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={onOpenShortcuts}
                className="rounded-lg p-1.5 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
                title="Atajos de teclado (?)"
                aria-label="Ver atajos de teclado"
              >
                <HelpCircle size={17} />
              </button>
            )}

            <button
              type="button"
              onClick={() => setQueueOpen(!queueOpen)}
              className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                queueOpen
                  ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                  : 'text-[#9CA3AF] hover:bg-white/5 hover:text-white'
              }`}
              title="Cola de reproducción (Q)"
              aria-label="Abrir cola de reproducción"
            >
              <ListMusic size={17} />
              <span className="hidden lg:inline">Cola</span>
              {upNextCount > 0 && (
                <span className="rounded-full bg-[#0066FF]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#93C5FD]">
                  {upNextCount}
                </span>
              )}
            </button>

            <div className="group flex items-center gap-2">
              <button
                type="button"
                onClick={toggleMute}
                className="rounded-full p-1.5 text-[#9CA3AF] transition hover:text-white"
                title={isMuted ? 'Activar sonido (M)' : 'Silenciar (M)'}
                aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
              >
                <VolumeIcon size={18} />
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={effectiveVolume}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Volumen"
                className="bm-slider h-4 w-24"
                style={{
                  background: `linear-gradient(to right, #0066FF 0%, #00FF66 ${volumePercent}%, #1E2D52 ${volumePercent}%, #1E2D52 100%)`,
                  backgroundSize: '100% 4px',
                  backgroundRepeat: 'no-repeat',
                  backgroundPosition: 'center',
                }}
              />
            </div>
          </div>
        </div>
      </footer>
  );
};
