import React, { useEffect, useRef, useState } from 'react';
import { ListEnd, ListPlus, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import type { Track } from '../../types/api';

interface AddToPlaylistMenuProps {
  track: Track;
  onRemoveFromPlaylist?: () => void;
  onOpenNewPlaylist?: (track: Track) => void;
}

export const AddToPlaylistMenu: React.FC<AddToPlaylistMenuProps> = ({
  track,
  onRemoveFromPlaylist,
  onOpenNewPlaylist,
}) => {
  const { playlists, addTrackToPlaylist } = useLibrary();
  const { addToQueue, playNextInQueue } = usePlayer();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
        aria-label="Opciones de pista"
        title="Opciones"
      >
        <MoreHorizontal size={17} />
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-0 top-9 z-40 w-56 overflow-hidden rounded-xl border border-white/10 bg-[#0D1426] py-1.5 shadow-panel backdrop-blur-xl"
        >
          <button
            type="button"
            onClick={() => {
              playNextInQueue(track);
              setOpen(false);
            }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.07] hover:text-white"
          >
            <ListEnd size={14} className="text-zinc-400" />
            <span>Reproducir a continuación</span>
          </button>
          <button
            type="button"
            onClick={() => {
              addToQueue(track);
              setOpen(false);
            }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.07] hover:text-white"
          >
            <ListPlus size={14} className="text-zinc-400" />
            <span>Añadir a la cola</span>
          </button>

          <div className="my-1.5 border-t border-white/[0.07]" />
          <p className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Añadir a playlist
          </p>

          {playlists.length === 0 ? (
            <p className="px-3.5 py-1.5 text-xs text-zinc-500">No hay playlists aún</p>
          ) : (
            <div className="max-h-40 overflow-y-auto">
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    void addTrackToPlaylist(pl.id, track.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-zinc-200 transition hover:bg-white/[0.07] hover:text-white"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: pl.coverColor || '#0066FF' }}
                  />
                  <span className="truncate">{pl.name}</span>
                </button>
              ))}
            </div>
          )}

          {onOpenNewPlaylist && (
            <button
              type="button"
              onClick={() => {
                onOpenNewPlaylist(track);
                setOpen(false);
              }}
              className="mt-1 flex w-full items-center gap-2.5 border-t border-white/[0.08] px-3.5 py-2 text-left text-xs font-medium text-[#2B82FF] transition hover:bg-white/[0.07]"
            >
              <Plus size={14} />
              <span>Nueva playlist...</span>
            </button>
          )}

          {onRemoveFromPlaylist && (
            <>
              <div className="my-1 border-t border-white/[0.07]" />
              <button
                type="button"
                onClick={() => {
                  onRemoveFromPlaylist();
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-rose-400 transition hover:bg-rose-500/10"
              >
                <Trash2 size={14} />
                <span>Quitar de esta playlist</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
