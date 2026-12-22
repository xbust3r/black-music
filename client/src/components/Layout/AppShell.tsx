import React, { useCallback, useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import type { Track } from '../../types/api';
import { NowPlayingView } from '../Player/NowPlayingView';
import { PlayerBar } from '../Player/PlayerBar';
import { QueueDrawer } from '../Player/QueueDrawer';
import { ShortcutsModal } from '../Player/ShortcutsModal';
import { PlaylistModal } from '../Playlists/PlaylistModal';
import { MobileNav } from './MobileNav';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export interface AppShellOutletContext {
  openNewPlaylistModal: (initialTrack?: Track) => void;
}

export const AppShell: React.FC = () => {
  const { createPlaylist, addTrackToPlaylist, toasts, dismissToast } = useLibrary();
  const { currentTrack, queueOpen, setQueueOpen, userPlayTrigger } = usePlayer();
  const navigate = useNavigate();

  const [playlistModalOpen, setPlaylistModalOpen] = useState(false);
  const [pendingTrack, setPendingTrack] = useState<Track | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [mobilePlaylistsOpen, setMobilePlaylistsOpen] = useState(false);

  // Automatically open full-screen "Reproduciendo ahora" when user clicks a song to play
  useEffect(() => {
    if (userPlayTrigger > 0) {
      setNowPlayingOpen(true);
    }
  }, [userPlayTrigger]);

  useEffect(() => {
    if (!currentTrack) {
      setNowPlayingOpen(false);
    }
  }, [currentTrack]);

  const handleToggleShortcuts = useCallback(() => {
    setShortcutsOpen((prev) => !prev);
  }, []);

  const handleEscape = useCallback(() => {
    if (shortcutsOpen) {
      setShortcutsOpen(false);
    } else if (playlistModalOpen) {
      setPlaylistModalOpen(false);
      setPendingTrack(null);
    } else if (queueOpen) {
      setQueueOpen(false);
    } else if (nowPlayingOpen) {
      setNowPlayingOpen(false);
    } else if (mobilePlaylistsOpen) {
      setMobilePlaylistsOpen(false);
    }
  }, [shortcutsOpen, playlistModalOpen, queueOpen, nowPlayingOpen, mobilePlaylistsOpen, setQueueOpen]);

  useKeyboardShortcuts({
    onToggleShortcuts: handleToggleShortcuts,
    onEscape: handleEscape,
  });

  const openNewPlaylistModal = (initialTrack?: Track) => {
    setPendingTrack(initialTrack ?? null);
    setPlaylistModalOpen(true);
  };

  const handleCreatePlaylist = async (payload: {
    name: string;
    description: string;
    coverColor: string;
  }) => {
    const created = await createPlaylist(payload);
    if (pendingTrack) {
      await addTrackToPlaylist(created.id, pendingTrack.id);
      setPendingTrack(null);
    } else {
      navigate(`/playlists/${created.id}`);
    }
  };

  return (
    <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#050811] text-[#F3F4F6]">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar onCreatePlaylist={() => openNewPlaylistModal()} />

        <div className="saenz-ambient-bg flex min-w-0 flex-1 flex-col overflow-hidden">
          <TopBar />

          <main className="relative flex-1 overflow-y-auto px-4 py-5 pb-40 md:px-6 md:py-6 md:pb-6 lg:px-8">
            <Outlet context={{ openNewPlaylistModal } satisfies AppShellOutletContext} />
          </main>
        </div>
      </div>

      {/* Hide compact PlayerBar while full-screen NowPlayingView is open (zero duplicated controls) */}
      {!nowPlayingOpen && (
        <PlayerBar
          onOpenNowPlaying={() => setNowPlayingOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      )}

      <MobileNav
        playlistsDrawerOpen={mobilePlaylistsOpen}
        onPlaylistsDrawerOpenChange={setMobilePlaylistsOpen}
        onCreatePlaylist={() => openNewPlaylistModal()}
      />

      <NowPlayingView open={nowPlayingOpen} onClose={() => setNowPlayingOpen(false)} />

      <QueueDrawer fullHeight={nowPlayingOpen} />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <PlaylistModal
        open={playlistModalOpen}
        onClose={() => {
          setPlaylistModalOpen(false);
          setPendingTrack(null);
        }}
        onSubmit={handleCreatePlaylist}
      />

      {/* Toast notifications */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-36 right-4 left-4 z-50 flex flex-col items-end gap-2 md:left-auto md:bottom-24 md:right-5"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-panel backdrop-blur-md ${
                toast.type === 'success'
                  ? 'border-[#00FF66]/40 bg-[#081F1A]/95 text-emerald-100'
                  : toast.type === 'error'
                    ? 'border-rose-500/40 bg-[#1F0E18]/95 text-rose-100'
                    : 'border-[#0066FF]/35 bg-[#0D1426]/95 text-[#F3F4F6]'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 size={15} className="shrink-0 text-[#00FF66]" />
              ) : toast.type === 'error' ? (
                <XCircle size={15} className="shrink-0 text-rose-400" />
              ) : (
                <Info size={15} className="shrink-0 text-[#2B82FF]" />
              )}
              <span className="flex-1 leading-snug">{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="rounded p-0.5 text-zinc-400 transition hover:text-white"
                aria-label="Cerrar aviso"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
