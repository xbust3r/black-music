import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Clock,
  Download,
  Heart,
  Home,
  Library,
  Loader2,
  Lock,
  LogOut,
  Plus,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { usePlayer } from '../../context/PlayerContext';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { getMonogram } from '../../utils/format';
import { SaenzLogo } from '../Brand/SaenzLogo';

interface SidebarProps {
  onCreatePlaylist: () => void;
}

const NAV_ITEMS = [
  { to: '/', label: 'Inicio', icon: Home, end: true },
  { to: '/library', label: 'Biblioteca', icon: Library, end: false },
  { to: '/favorites', label: 'Favoritos', icon: Heart, end: false },
  { to: '/downloads', label: 'Descargadas', icon: Download, end: false },
  { to: '/recent', label: 'Recientes', icon: Clock, end: false },
  { to: '/settings', label: 'Configuración', icon: Settings, end: false },
];

export const Sidebar: React.FC<SidebarProps> = ({ onCreatePlaylist }) => {
  const { authStatus, playlists, demoMode, setDemoMode, stats, tracks } = useLibrary();
  const { cachedTrackIds } = usePlayer();
  const ownerAuth = useOwnerAuth();
  const { canInstall, isInstalled, promptInstall } = usePwaInstall();
  const [loggingOut, setLoggingOut] = useState(false);

  const downloadedCount = tracks.reduce(
    (acc, t) => (!t.isDemo && cachedTrackIds.has(t.id) ? acc + 1 : acc),
    0
  );

  const handleOwnerLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await ownerAuth.logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-white/[0.08] bg-[#080D1B]/95 select-none lg:w-64">
      {/* Brand header */}
      <div className="flex items-center justify-between px-5 py-5">
        <NavLink to="/" className="flex items-center gap-3 group">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#0066FF]/35 bg-[#0D1426] p-1.5 shadow-glow transition group-hover:scale-105 group-hover:border-[#00FF66]/45">
            <SaenzLogo className="h-full w-full" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-bold tracking-tight text-white">Black Music</span>
            </div>
            <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-widest text-[#9CA3AF]">
              <Lock size={9} className="text-[#00FF66]" />
              <span>
                saenz.pe · {ownerAuth.ownerAuthEnabled ? 'Privado' : 'Local'}
              </span>
            </div>
          </div>
        </NavLink>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Navegación principal" className="px-3">
        <ul className="space-y-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                    isActive
                      ? 'border border-[#0066FF]/30 bg-[#121C36] text-white shadow-sm'
                      : 'border border-transparent text-[#9CA3AF] hover:bg-white/[0.04] hover:text-[#F3F4F6]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-3">
                      <Icon
                        size={18}
                        className={isActive ? 'text-[#2B82FF]' : 'text-[#9CA3AF]'}
                      />
                      <span>{label}</span>
                    </span>
                    {to === '/favorites' && stats.totalFavorites > 0 && (
                      <span className="rounded-full bg-[#0066FF]/15 px-2 py-0.5 font-mono text-[10px] text-[#93C5FD]">
                        {stats.totalFavorites}
                      </span>
                    )}
                    {to === '/downloads' && downloadedCount > 0 && (
                      <span className="rounded-full bg-[#00FF66]/15 px-2 py-0.5 font-mono text-[10px] text-[#00FF66]">
                        {downloadedCount}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {/* Playlists section */}
      <div className="mt-6 flex min-h-0 flex-1 flex-col border-t border-white/[0.08] pt-4">
        <div className="mb-2 flex items-center justify-between px-5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
            Playlists
          </span>
          <button
            type="button"
            onClick={onCreatePlaylist}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#9CA3AF] transition hover:bg-white/5 hover:text-[#00FF66]"
            title="Crear nueva playlist"
          >
            <Plus size={14} />
            <span>Nueva</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-3">
          {playlists.length === 0 ? (
            <button
              type="button"
              onClick={onCreatePlaylist}
              className="mt-1 flex w-full items-center gap-2.5 rounded-xl border border-dashed border-white/10 px-3.5 py-3 text-left text-xs text-[#9CA3AF] transition hover:border-[#0066FF]/60 hover:text-white"
            >
              <Plus size={15} className="text-[#0066FF]" />
              <span>Crear tu primera playlist</span>
            </button>
          ) : (
            <ul className="space-y-0.5">
              {playlists.map((pl) => (
                <li key={pl.id}>
                  <NavLink
                    to={`/playlists/${pl.id}`}
                    className={({ isActive }) =>
                      `flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-sm transition ${
                        isActive
                          ? 'bg-[#121C36] font-medium text-white'
                          : 'text-[#9CA3AF] hover:bg-white/[0.04] hover:text-zinc-200'
                      }`
                    }
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: pl.coverColor || '#0066FF' }}
                      />
                      <span className="truncate">{pl.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                      {pl.trackCount}
                    </span>
                  </NavLink>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Compact Demo Mode toggle banner */}
      {(!authStatus.authenticated || demoMode) && (
        <div className="border-t border-white/[0.08] p-3">
          <div
            className={`rounded-xl border p-3 transition ${
              demoMode
                ? 'border-[#00FF66]/40 bg-[#00FF66]/10'
                : 'border-white/[0.08] bg-[#0D1426]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={15} className={demoMode ? 'text-[#00FF66]' : 'text-[#2B82FF]'} />
                <span className="text-xs font-semibold text-white">Modo Demo</span>
              </div>
              <button
                type="button"
                onClick={() => setDemoMode(!demoMode)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  demoMode
                    ? 'bg-white/10 text-zinc-200 hover:bg-white/20'
                    : 'bg-[#0066FF] text-white hover:bg-[#2B82FF]'
                }`}
              >
                {demoMode ? 'Salir' : 'Probar'}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#9CA3AF]">
              {demoMode
                ? 'Escuchando 5 pistas locales sintetizadas sin conexión externa.'
                : 'Prueba el reproductor al instante antes de conectar Google Drive.'}
            </p>
          </div>
        </div>
      )}

      {/* Compact PWA Install CTA */}
      {canInstall && !isInstalled && (
        <div className="border-t border-white/[0.08] px-3 pt-3">
          <button
            type="button"
            onClick={() => void promptInstall()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#0066FF]/45 bg-[#0066FF]/15 px-3 py-2 text-xs font-semibold text-[#93C5FD] transition hover:bg-[#0066FF] hover:text-white"
          >
            <Download size={14} />
            <span>Instalar App</span>
          </button>
        </div>
      )}

      {/* Owner private session footer (PHP private hosting mode) */}
      {ownerAuth.ownerAuthEnabled && ownerAuth.authenticated && (
        <div className="border-t border-white/[0.08] px-3 py-3">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0D1426] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0066FF]/20 font-mono text-[11px] font-bold text-[#93C5FD]">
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
              title="Cerrar sesión privada del servidor"
              className="flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200 disabled:opacity-50"
            >
              {loggingOut ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <LogOut size={12} />
              )}
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
