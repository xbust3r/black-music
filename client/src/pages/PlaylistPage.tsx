import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { Disc3, Loader2, Pencil, Play, Shuffle, Trash2 } from 'lucide-react';
import type { AppShellOutletContext } from '../components/Layout/AppShell';
import { OfflineDownloadButton } from '../components/Library/OfflineDownloadButton';
import { TrackTable } from '../components/Library/TrackTable';
import { PlaylistModal } from '../components/Playlists/PlaylistModal';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import type { PlaylistDetail } from '../types/api';
import { formatTotalDuration } from '../utils/format';

export const PlaylistPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { openNewPlaylistModal } = useOutletContext<AppShellOutletContext>();
  const {
    getPlaylistDetail,
    updatePlaylist,
    deletePlaylist,
    removeTrackFromPlaylist,
    playlistRevision,
  } = useLibrary();
  const { playList } = usePlayer();

  const [playlist, setPlaylist] = useState<PlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isDeletingRef = useRef(false);

  useEffect(() => {
    isDeletingRef.current = false;
    setConfirmDelete(false);
  }, [id]);

  useEffect(() => {
    if (!id || isDeletingRef.current) return;
    let cancelled = false;
    setLoading(true);
    void getPlaylistDetail(id)
      .then((detail) => {
        if (!cancelled) {
          setPlaylist(detail);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, getPlaylistDetail, playlistRevision]);

  if (loading && !playlist) {
    return (
      <div className="flex h-64 items-center justify-center gap-2.5 text-sm text-[#9CA3AF]">
        <Loader2 size={18} className="animate-spin text-[#0066FF]" />
        <span>Cargando playlist...</span>
      </div>
    );
  }

  if (!playlist) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/10 bg-[#0D1426] p-10 text-center">
        <h1 className="text-xl font-bold text-white">Playlist no encontrada</h1>
        <p className="mt-2 text-sm text-[#9CA3AF]">
          Es posible que haya sido eliminada o pertenezca a otro modo (Drive / Demo).
        </p>
        <Link
          to="/library"
          className="mt-5 inline-flex rounded-full bg-[#0066FF] px-5 py-2 text-sm font-semibold text-white shadow-glow hover:bg-[#2B82FF]"
        >
          Ir a la Biblioteca
        </Link>
      </div>
    );
  }

  const tracks = playlist.tracks.map((item) => item.track);
  const accentColor = playlist.coverColor || '#0066FF';

  const handleUpdate = async (payload: {
    name: string;
    description: string;
    coverColor: string;
  }) => {
    await updatePlaylist(playlist.id, payload);
  };

  const handleDelete = async () => {
    isDeletingRef.current = true;
    setDeleting(true);
    try {
      await deletePlaylist(playlist.id);
      navigate('/library', { replace: true });
    } catch (err) {
      isDeletingRef.current = false;
      throw err;
    } finally {
      setDeleting(false);
    }
  };

  const handleRemoveTrack = async (trackId: string) => {
    await removeTrackFromPlaylist(playlist.id, trackId);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      {/* Custom color playlist hero */}
      <section
        className="relative overflow-hidden rounded-3xl border border-white/[0.08] p-7"
        style={{
          background: `linear-gradient(135deg, ${accentColor}38 0%, #0D1426 55%, #080D1B 100%)`,
        }}
      >
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
          <div
            className="flex h-36 w-36 shrink-0 items-center justify-center rounded-2xl text-[#050811] shadow-panel"
            style={{ backgroundColor: accentColor }}
          >
            <Disc3 size={56} className="stroke-[2]" />
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-zinc-300">
              Playlist
            </p>
            <h1 className="truncate text-4xl font-extrabold tracking-tight text-white">
              {playlist.name}
            </h1>
            {playlist.description && (
              <p className="max-w-2xl text-sm text-zinc-300">{playlist.description}</p>
            )}
            <p className="text-xs font-medium text-zinc-400">
              {playlist.trackCount} {playlist.trackCount === 1 ? 'canción' : 'canciones'} ·{' '}
              {formatTotalDuration(playlist.totalDurationMs)}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {tracks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => playList(tracks, 0)}
                  className="flex items-center gap-2 rounded-full bg-[#0066FF] px-6 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
                >
                  <Play size={16} className="fill-current" />
                  <span>Reproducir</span>
                </button>
                <button
                  type="button"
                  onClick={() => playList(tracks, 0, { shuffle: true })}
                  className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.12]"
                >
                  <Shuffle size={15} />
                  <span>Aleatorio</span>
                </button>
                <OfflineDownloadButton tracks={tracks} />
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/25 hover:text-white"
            >
              <Pencil size={14} />
              <span>Editar</span>
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
              >
                <Trash2 size={14} />
                <span>Eliminar</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-950/70 px-3 py-1.5">
                <span className="text-xs text-rose-200">¿Eliminar?</span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  className="rounded-lg bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
                >
                  Sí
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg px-2 py-1 text-xs text-zinc-300 hover:text-white"
                >
                  No
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <TrackTable
        tracks={tracks}
        onRemoveFromPlaylist={(trackId) => void handleRemoveTrack(trackId)}
        onOpenNewPlaylist={(track) => openNewPlaylistModal(track)}
        emptyTitle="Esta playlist aún no tiene canciones"
        emptySubtitle="Abre tu Biblioteca y usa el botón de opciones (⋯) en cualquier canción para añadirla aquí."
      />

      <PlaylistModal
        open={editOpen}
        initialPlaylist={playlist}
        onClose={() => setEditOpen(false)}
        onSubmit={handleUpdate}
      />
    </div>
  );
};
