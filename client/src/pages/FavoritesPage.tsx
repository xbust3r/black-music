import React, { useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Heart, Play, Shuffle } from 'lucide-react';
import type { AppShellOutletContext } from '../components/Layout/AppShell';
import { TrackTable } from '../components/Library/TrackTable';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { formatTotalDuration } from '../utils/format';

export const FavoritesPage: React.FC = () => {
  const { openNewPlaylistModal } = useOutletContext<AppShellOutletContext>();
  const { tracks } = useLibrary();
  const { playList } = usePlayer();

  const favoriteTracks = useMemo(() => tracks.filter((t) => t.isFavorite), [tracks]);
  const totalDurationMs = useMemo(
    () => favoriteTracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0),
    [favoriteTracks]
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <section className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-br from-[#0A254B] via-[#0D1426] to-[#081F1A] p-7">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
          <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0066FF] via-[#2A78B6] to-[#40AE71] shadow-panel">
            <Heart size={54} className="fill-white text-white" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#93C5FD]">
              Colección privada
            </p>
            <h1 className="text-4xl font-extrabold tracking-tight text-white">Favoritos</h1>
            <p className="text-sm text-zinc-300">
              {favoriteTracks.length} {favoriteTracks.length === 1 ? 'canción' : 'canciones'} ·{' '}
              {formatTotalDuration(totalDurationMs)}
            </p>
          </div>
        </div>

        {favoriteTracks.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => playList(favoriteTracks, 0)}
              className="flex items-center gap-2 rounded-full bg-[#0066FF] px-6 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
            >
              <Play size={16} className="fill-current" />
              <span>Reproducir favoritos</span>
            </button>
            <button
              type="button"
              onClick={() => playList(favoriteTracks, 0, { shuffle: true })}
              className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.12]"
            >
              <Shuffle size={15} />
              <span>Aleatorio</span>
            </button>
          </div>
        )}
      </section>

      <TrackTable
        tracks={favoriteTracks}
        onOpenNewPlaylist={(track) => openNewPlaylistModal(track)}
        emptyTitle="Aún no tienes canciones favoritas"
        emptySubtitle="Pulsa el icono de corazón en cualquier canción o en el reproductor inferior para guardarla aquí."
      />
    </div>
  );
};
