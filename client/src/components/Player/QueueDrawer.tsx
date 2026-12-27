import React from 'react';
import { ListMusic, Play, Trash2, X } from 'lucide-react';
import { usePlayer } from '../../context/PlayerContext';
import type { ViewportLayout } from '../../hooks/useViewportLayout';
import { formatDuration } from '../../utils/format';
import { TrackArtwork } from './TrackArtwork';

interface QueueDrawerProps {
  fullHeight?: boolean;
  layout?: ViewportLayout;
}

export const QueueDrawer: React.FC<QueueDrawerProps> = ({
  fullHeight = false,
  layout = 'desktop',
}) => {
  const {
    queue,
    currentIndex,
    currentTrack,
    isPlaying,
    queueOpen,
    setQueueOpen,
    jumpToQueueIndex,
    removeFromQueue,
    clearQueue,
  } = usePlayer();

  if (!queueOpen) return null;

  const upNext = queue
    .map((track, idx) => ({ track, idx }))
    .filter(({ idx }) => idx > currentIndex);

  const bottomClass = fullHeight
    ? 'bottom-0 pb-[env(safe-area-inset-bottom)]'
    : layout === 'desktop'
      ? 'bottom-[88px]'
      : layout === 'mobile-landscape'
        ? 'bottom-[58px]'
        : 'bottom-0 pb-[env(safe-area-inset-bottom)]';

  return (
    <div
      className={`fixed top-0 right-0 z-[60] flex w-full max-w-sm flex-col border-l border-white/[0.08] bg-[#0D1426]/95 pr-[env(safe-area-inset-right)] shadow-panel backdrop-blur-xl ${bottomClass}`}
    >
      <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <ListMusic size={18} className="text-[#2B82FF]" />
          <h2 className="text-sm font-semibold text-white">Cola de reproducción</h2>
        </div>
        <div className="flex items-center gap-1">
          {queue.length > 0 && (
            <button
              type="button"
              onClick={clearQueue}
              className="rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-400 transition hover:bg-white/5 hover:text-rose-400"
            >
              Limpiar
            </button>
          )}
          <button
            type="button"
            onClick={() => setQueueOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/5 hover:text-white"
            aria-label="Cerrar cola"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {!currentTrack && queue.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-zinc-500">
              <ListMusic size={22} />
            </div>
            <p className="text-sm font-medium text-zinc-300">Tu cola está vacía</p>
            <p className="mt-1 text-xs text-zinc-500">
              Reproduce una canción o añade pistas desde la biblioteca para verlas aquí.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {currentTrack && (
              <section>
                <h3 className="mb-2.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Reproduciendo ahora
                </h3>
                <div className="flex items-center gap-3 rounded-xl border border-[#0066FF]/35 bg-[#0066FF]/[0.12] p-2.5">
                  <TrackArtwork
                    track={currentTrack}
                    size="sm"
                    isPlaying={isPlaying}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#93C5FD]">
                      {currentTrack.title}
                    </p>
                    <p className="truncate text-xs text-zinc-400">{currentTrack.artist}</p>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-zinc-400">
                    {formatDuration(currentTrack.durationMs)}
                  </span>
                </div>
              </section>
            )}

            <section>
              <div className="mb-2.5 flex items-center justify-between px-1">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  A continuación ({upNext.length})
                </h3>
              </div>

              {upNext.length === 0 ? (
                <p className="px-1 text-xs text-zinc-500">
                  No hay más pistas pendientes en la cola.
                </p>
              ) : (
                <ul className="space-y-1">
                  {upNext.map(({ track, idx }) => (
                    <li
                      key={`${track.id}-${idx}`}
                      className="group flex items-center gap-3 rounded-lg p-2 transition hover:bg-white/[0.06]"
                    >
                      <button
                        type="button"
                        onClick={() => jumpToQueueIndex(idx)}
                        className="relative flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="relative">
                          <TrackArtwork track={track} size="xs" />
                          <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/60 opacity-0 transition group-hover:opacity-100">
                            <Play size={14} className="fill-white text-white" />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-zinc-100 group-hover:text-white">
                            {track.title}
                          </p>
                          <p className="truncate text-xs text-zinc-400">{track.artist}</p>
                        </div>
                      </button>

                      <span className="font-mono text-xs tabular-nums text-zinc-500">
                        {formatDuration(track.durationMs)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeFromQueue(idx)}
                        className="rounded p-1 text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-rose-400 group-hover:opacity-100"
                        title="Quitar de la cola"
                        aria-label="Quitar de la cola"
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
