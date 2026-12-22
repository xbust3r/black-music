import React, { useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Clock, Play, Shuffle } from 'lucide-react';
import type { AppShellOutletContext } from '../components/Layout/AppShell';
import { TrackTable } from '../components/Library/TrackTable';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';

export const RecentPage: React.FC = () => {
  const { openNewPlaylistModal } = useOutletContext<AppShellOutletContext>();
  const { history } = useLibrary();
  const { playList } = usePlayer();

  const recentTracks = useMemo(() => history.map((item) => item.track), [history]);
  const playedAtMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of history) {
      if (!map[item.track.id]) {
        map[item.track.id] = item.playedAt;
      }
    }
    return map;
  }, [history]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#0066FF]/30 bg-[#0D1426] text-[#2B82FF]">
            <Clock size={26} />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-white">Recientes</h1>
            <p className="mt-1 text-sm text-[#9CA3AF]">
              Historial de las últimas {recentTracks.length}{' '}
              {recentTracks.length === 1 ? 'pista escuchada' : 'pistas escuchadas'}.
            </p>
          </div>
        </div>

        {recentTracks.length > 0 && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => playList(recentTracks, 0)}
              className="flex items-center gap-2 rounded-full bg-[#0066FF] px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
            >
              <Play size={15} className="fill-current" />
              <span>Reproducir historial</span>
            </button>
            <button
              type="button"
              onClick={() => playList(recentTracks, 0, { shuffle: true })}
              className="flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
            >
              <Shuffle size={15} />
              <span>Aleatorio</span>
            </button>
          </div>
        )}
      </div>

      <TrackTable
        tracks={recentTracks}
        showPlays={false}
        playedAtMap={playedAtMap}
        onOpenNewPlaylist={(track) => openNewPlaylistModal(track)}
        emptyTitle="Todavía no hay historial de reproducción"
        emptySubtitle="Las canciones que escuches aparecerán automáticamente aquí con su marca de tiempo."
      />
    </div>
  );
};
