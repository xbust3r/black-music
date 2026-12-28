import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Clock,
  Download,
  Heart,
  Home,
  Library,
  ListMusic,
  Loader2,
  LogOut,
  Plus,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { usePlayer } from '../../context/PlayerContext';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { getMonogram } from '../../utils/format';
import { SaenzLogo } from '../Brand/SaenzLogo';

interface MobileNavProps {
  mode: 'bottom' | 'rail';
  playlistsDrawerOpen: boolean;
  onPlaylistsDrawerOpenChange: (open: boolean) => void;
  onCreatePlaylist: () => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({
  mode,
  playlistsDrawerOpen,
  onPlaylistsDrawerOpenChange,
  onCreatePlaylist,
}) => {
  const { authStatus, playlists, demoMode, setDemoMode, tracks } = useLibrary();
  const { cachedTrackIds } = usePlayer();
  const ownerAuth = useOwnerAuth();
  const { canInstall, isInstalled, promptInstall } = usePwaInstall();
  const location = useLocation();
  const [loggingOut, setLoggingOut] = useState(false);

  const isPlaylistsRoute = location.pathname.startsWith('/playlists/');
  const isRail = mode === 'rail';
  const downloadedCount = tracks.reduce(
    (acc, t) => (!t.isDemo && cachedTrackIds.has(t.id) ? acc + 1 : acc),
    0
  );

  const handleOwnerLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      onPlaylistsDrawerOpenChange(false);
      await ownerAuth.logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <>
      {isRail ? (
        /* Apple Music / Spotify-inspired Compact Landscape Left Rail (respects notch safe-area-inset-left) */
        <aside
          aria-label="Navegación horizontal"
          className="flex h-full shrink-0 flex-col items-center border-r border-white/[0.08] bg-[#080D1B]/95 pl-[env(safe-area-inset-left)] select-none"
        >
          <div className="flex h-full w-[66px] flex-col items-center justify-between overflow-y-auto py-2">
            <NavLink
              to="/"
              onClick={() => onPlaylistsDrawerOpenChange(false)}
              title="Black Music"
              aria-label="Black Music Inicio"
              className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#0066FF]/35 bg-[#0D1426] p-1 shadow-glow transition hover:border-[#00FF66]/45"
            >
              <SaenzLogo className="h-full w-full" />
            </NavLink>

            <nav aria-label="Navegación principal" className="flex w-full flex-col items-center gap-1 px-1.5">
              <NavLink
                to="/"
                end
                onClick={() => onPlaylistsDrawerOpenChange(false)}
                className={({ isActive }) =>
                  `flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-medium transition ${
                    isActive && !playlistsDrawerOpen
                      ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                      : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-white'
                  }`
                }
              >
                <Home size={17} />
                <span>Inicio</span>
              </NavLink>

              <NavLink
                to="/library"
                onClick={() => onPlaylistsDrawerOpenChange(false)}
                className={({ isActive }) =>
                  `flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-medium transition ${
                    isActive && !playlistsDrawerOpen
                      ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                      : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-white'
                  }`
                }
              >
                <Library size={17} />
                <span>Biblioteca</span>
              </NavLink>

              <NavLink
                to="/favorites"
                onClick={() => onPlaylistsDrawerOpenChange(false)}
                className={({ isActive }) =>
                  `flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-medium transition ${
                    isActive && !playlistsDrawerOpen
                      ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                      : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-white'
                  }`
                }
              >
                <Heart size={17} />
                <span>Favoritos</span>
              </NavLink>

              <NavLink
                to="/downloads"
                onClick={() => onPlaylistsDrawerOpenChange(false)}
                className={({ isActive }) =>
                  `flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-medium transition ${
                    isActive && !playlistsDrawerOpen
                      ? 'bg-[#00FF66]/15 text-[#00FF66]'
                      : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-white'
                  }`
                }
              >
                <Download size={17} />
                <span>Caché</span>
              </NavLink>

              <button
                type="button"
                onClick={() => onPlaylistsDrawerOpenChange(!playlistsDrawerOpen)}
                className={`flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-medium transition ${
                  playlistsDrawerOpen || isPlaylistsRoute
                    ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                    : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-white'
                }`}
                aria-expanded={playlistsDrawerOpen}
                aria-label="Abrir playlists y cuenta"
              >
                <ListMusic size={17} />
                <span>Playlists</span>
              </button>

              <NavLink
                to="/settings"
                onClick={() => onPlaylistsDrawerOpenChange(false)}
                className={({ isActive }) =>
                  `flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-medium transition ${
                    isActive && !playlistsDrawerOpen
                      ? 'bg-[#0066FF]/20 text-[#93C5FD]'
                      : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-white'
                  }`
                }
              >
                <Settings size={17} />
                <span>Ajustes</span>
              </NavLink>
            </nav>
          </div>
        </aside>
      ) : (
        /* Fixed Portrait Mobile Bottom Navigation Bar (Apple Music / Spotify tab bar) */
        <nav
          aria-label="Navegación móvil"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-[#080D1B]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
        >
          <div className="grid h-16 grid-cols-5 items-center px-1">
            <NavLink
              to="/"
              end
              onClick={() => onPlaylistsDrawerOpenChange(false)}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition ${
                  isActive && !playlistsDrawerOpen ? 'text-[#2B82FF]' : 'text-[#9CA3AF] hover:text-white'
                }`
              }
            >
              <Home size={20} />
              <span>Inicio</span>
            </NavLink>

            <NavLink
              to="/library"
              onClick={() => onPlaylistsDrawerOpenChange(false)}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition ${
                  isActive && !playlistsDrawerOpen ? 'text-[#2B82FF]' : 'text-[#9CA3AF] hover:text-white'
                }`
              }
            >
              <Library size={20} />
              <span>Biblioteca</span>
            </NavLink>

            <NavLink
              to="/favorites"
              onClick={() => onPlaylistsDrawerOpenChange(false)}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition ${
                  isActive && !playlistsDrawerOpen ? 'text-[#2B82FF]' : 'text-[#9CA3AF] hover:text-white'
                }`
              }
            >
              <Heart size={20} />
              <span>Favoritos</span>
            </NavLink>

            <button
              type="button"
              onClick={() => onPlaylistsDrawerOpenChange(!playlistsDrawerOpen)}
              className={`flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition ${
                playlistsDrawerOpen || isPlaylistsRoute
                  ? 'text-[#2B82FF]'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
              aria-expanded={playlistsDrawerOpen}
              aria-label="Abrir playlists y cuenta"
            >
              <ListMusic size={20} />
              <span>Playlists</span>
            </button>

            <NavLink
              to="/settings"
              onClick={() => onPlaylistsDrawerOpenChange(false)}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition ${
                  isActive && !playlistsDrawerOpen ? 'text-[#2B82FF]' : 'text-[#9CA3AF] hover:text-white'
                }`
              }
            >
              <Settings size={20} />
              <span>Ajustes</span>
            </NavLink>
          </div>
        </nav>
      )}

      {/* Playlists & Account Sheet (side drawer in landscape phone, bottom sheet in portrait phone) */}
      {playlistsDrawerOpen && (
        <div
          className={`fixed inset-0 z-40 flex bg-black/70 backdrop-blur-sm ${
            isRail ? 'justify-start' : 'flex-col justify-end'
          }`}
          onClick={() => onPlaylistsDrawerOpenChange(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Playlists y menú privado"
        >
          <div
            className={`flex flex-col bg-[#0D1426] shadow-2xl ${
              isRail
                ? 'h-full w-80 max-w-[85vw] border-r border-white/10 pl-[env(safe-area-inset-left)] pb-[env(safe-area-inset-bottom)]'
                : 'max-h-[82dvh] rounded-t-3xl border-t border-white/10 pb-[env(safe-area-inset-bottom)]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag indicator (portrait sheet only) */}
            {!isRail && (
              <div className="flex justify-center pt-3 pb-1">
                <div className="h-1 w-10 rounded-full bg-white/15" />
              </div>
            )}

            {/* Sheet header */}
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0066FF]/35 bg-[#050811] p-1.5">
                  <SaenzLogo className="h-full w-full" />
                </div>
                <div>
                  <h2 className="text-sm font-bold leading-tight text-white">Tus Playlists</h2>
                  <p className="text-[10px] uppercase tracking-widest text-[#9CA3AF]">
                    Black Music · saenz.pe
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onPlaylistsDrawerOpenChange(false);
                    onCreatePlaylist();
                  }}
                  className="flex items-center gap-1 rounded-full bg-[#0066FF] px-3 py-1.5 text-xs font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
                >
                  <Plus size={14} />
                  <span>Nueva Playlist</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPlaylistsDrawerOpenChange(false)}
                  className="rounded-lg p-1.5 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
                  aria-label="Cerrar menú de playlists"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Playlists list & quick links */}
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <NavLink
                  to="/downloads"
                  onClick={() => onPlaylistsDrawerOpenChange(false)}
                  className={({ isActive }) =>
                    `flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] px-3.5 py-2.5 text-sm font-medium transition ${
                      isActive
                        ? 'border-[#00FF66]/40 bg-[#121C36] text-[#00FF66]'
                        : 'bg-[#121C36]/55 text-zinc-200 hover:bg-[#121C36]'
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5">
                    <Download size={16} className="text-[#00FF66]" />
                    <span>Descargadas</span>
                  </span>
                  {downloadedCount > 0 && (
                    <span className="rounded-full bg-[#00FF66]/15 px-2 py-0.5 font-mono text-[11px] text-[#00FF66]">
                      {downloadedCount}
                    </span>
                  )}
                </NavLink>

                <NavLink
                  to="/recent"
                  onClick={() => onPlaylistsDrawerOpenChange(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-xl border border-white/[0.08] px-3.5 py-2.5 text-sm font-medium transition ${
                      isActive
                        ? 'bg-[#121C36] text-[#2B82FF]'
                        : 'bg-[#121C36]/55 text-zinc-200 hover:bg-[#121C36]'
                    }`
                  }
                >
                  <Clock size={16} className="text-[#2B82FF]" />
                  <span>Escuchado recientemente</span>
                </NavLink>
              </div>

              {playlists.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onPlaylistsDrawerOpenChange(false);
                    onCreatePlaylist();
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 px-4 py-6 text-xs text-[#9CA3AF] transition hover:border-[#0066FF]/60 hover:text-white"
                >
                  <Plus size={15} className="text-[#0066FF]" />
                  <span>Crear tu primera playlist</span>
                </button>
              ) : (
                <ul className="space-y-1">
                  {playlists.map((pl) => (
                    <li key={pl.id}>
                      <NavLink
                        to={`/playlists/${pl.id}`}
                        onClick={() => onPlaylistsDrawerOpenChange(false)}
                        className={({ isActive }) =>
                          `flex items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-sm transition ${
                            isActive
                              ? 'bg-[#121C36] font-semibold text-white'
                              : 'text-zinc-300 hover:bg-white/[0.04]'
                          }`
                        }
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: pl.coverColor || '#0066FF' }}
                          />
                          <span className="truncate">{pl.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-xs text-[#9CA3AF]">
                          {pl.trackCount}
                        </span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
              )}

              {/* Compact PWA Install CTA on mobile */}
              {canInstall && !isInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    onPlaylistsDrawerOpenChange(false);
                    void promptInstall();
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#0066FF]/45 bg-[#0066FF]/15 px-3 py-2.5 text-xs font-semibold text-[#93C5FD] transition hover:bg-[#0066FF] hover:text-white"
                >
                  <Download size={14} />
                  <span>Instalar App (PWA)</span>
                </button>
              )}

              {/* Demo mode toggle on mobile when Drive not connected */}
              {(!authStatus.authenticated || demoMode) && (
                <div
                  className={`rounded-2xl border p-3.5 ${
                    demoMode
                      ? 'border-[#00FF66]/40 bg-[#00FF66]/10'
                      : 'border-white/[0.08] bg-[#050811]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles size={15} className={demoMode ? 'text-[#00FF66]' : 'text-[#2B82FF]'} />
                      <span className="text-xs font-semibold text-white">Modo Demo</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDemoMode(!demoMode);
                        onPlaylistsDrawerOpenChange(false);
                      }}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                        demoMode
                          ? 'bg-white/10 text-zinc-200'
                          : 'bg-[#0066FF] text-white'
                      }`}
                    >
                      {demoMode ? 'Salir' : 'Probar'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Owner private session logout footer */}
            {ownerAuth.ownerAuthEnabled && ownerAuth.authenticated && (
              <div className="border-t border-white/[0.08] px-4 py-3">
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#050811] px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0066FF]/20 font-mono text-xs font-bold text-[#93C5FD]">
                      {getMonogram(ownerAuth.username)}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#F3F4F6]">
                        {ownerAuth.username ?? 'Propietario'}
                      </p>
                      <p className="text-[10px] text-[#9CA3AF]">Sesión privada</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={loggingOut}
                    onClick={() => void handleOwnerLogout()}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    {loggingOut ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <LogOut size={13} />
                    )}
                    <span>Cerrar sesión</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
