import React, { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, CloudOff, Loader2, RefreshCw, Search, Sparkles, Square, WifiOff, X } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { FOCUS_SEARCH_EVENT } from '../../hooks/useKeyboardShortcuts';
import { getMonogram } from '../../utils/format';

export const TopBar: React.FC = () => {
  const {
    authStatus,
    syncStatus,
    backendOnline,
    demoMode,
    searchQuery,
    setSearchQuery,
    startSync,
    cancelSync,
    cancellingSync,
  } = useLibrary();

  const { offlineMode } = useOwnerAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleFocusSearch = () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener(FOCUS_SEARCH_EVENT, handleFocusSearch);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, handleFocusSearch);
  }, []);

  const isSyncing = syncStatus.status === 'syncing';
  const canSync = !demoMode && authStatus.authenticated && Boolean(authStatus.selectedFolder);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (value.trim() && location.pathname !== '/library') {
      navigate('/library');
    }
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#050811]/80 px-4 backdrop-blur-xl md:h-16 md:gap-4 md:px-6">
      {/* Instant search */}
      <div className="relative flex-1 max-w-md">
        <Search
          size={16}
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
        />
        <input
          ref={searchInputRef}
          type="search"
          value={searchQuery}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Buscar canciones, artistas o álbumes..."
          aria-label="Buscar en tu biblioteca"
          className="w-full rounded-full border border-white/[0.08] bg-[#0D1426]/85 py-2 pl-10 pr-12 text-sm text-white placeholder-[#9CA3AF]/75 outline-none transition focus:border-[#0066FF] focus:bg-[#121C36]"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#9CA3AF] transition hover:text-white"
            aria-label="Limpiar búsqueda"
          >
            <X size={14} />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-white/10 bg-[#050811] px-1.5 py-0.5 font-mono text-[10px] text-[#9CA3AF] sm:inline-block">
            /
          </kbd>
        )}
      </div>

      {/* Right status pills */}
      <div className="flex items-center gap-3">
        {offlineMode ? (
          <div className="flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200">
            <WifiOff size={13} className="text-amber-300" />
            <span>Sin conexión · Modo Offline</span>
          </div>
        ) : (
          <>
            {!backendOnline && !demoMode && (
              <div className="hidden items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 sm:flex">
                <CloudOff size={13} />
                <span>Servidor desconectado</span>
              </div>
            )}

            {demoMode ? (
              <div className="flex items-center gap-1.5 rounded-full border border-[#00FF66]/35 bg-[#00FF66]/10 px-3 py-1.5 text-xs font-semibold text-[#00FF66]">
                <Sparkles size={13} />
                <span>Modo Demo Activo</span>
              </div>
            ) : isSyncing ? (
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-2 rounded-full border border-[#0066FF]/40 bg-[#0066FF]/15 px-3 py-1.5 text-xs font-medium text-[#93C5FD]">
                  <Loader2 size={14} className="animate-spin text-[#0066FF]" />
                  <span className="hidden sm:inline">
                    Sincronizando · {syncStatus.filesFound} pistas ({syncStatus.foldersScanned} carpetas)
                  </span>
                  <span className="sm:hidden">{syncStatus.filesFound}</span>
                </div>
                <button
                  type="button"
                  disabled={cancellingSync}
                  onClick={() => void cancelSync()}
                  title="Detener sincronización"
                  className="flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                >
                  {cancellingSync ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Square size={11} className="fill-current" />
                  )}
                  <span>Detener</span>
                </button>
              </div>
            ) : canSync ? (
              <button
                type="button"
                onClick={() => void startSync()}
                className="flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426] px-3.5 py-1.5 text-xs font-medium text-[#F3F4F6] transition hover:border-[#0066FF]/60 hover:bg-[#121C36] hover:text-white"
                title={`Sincronizar carpeta: ${authStatus.selectedFolder?.name ?? ''}`}
              >
                <RefreshCw size={13} className="text-[#2B82FF]" />
                <span className="hidden sm:inline">
                  {syncStatus.status === 'cancelled' ? 'Volver a sincronizar' : 'Sincronizar'}
                </span>
              </button>
            ) : null}
          </>
        )}

        {/* User badge (local monogram — zero external images) */}
        {authStatus.authenticated && authStatus.user ? (
          <Link
            to="/settings"
            className="flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-[#0D1426] py-1 pl-1.5 pr-3.5 transition hover:border-[#0066FF]/45 hover:bg-[#121C36]"
            title={`${authStatus.user.name} (${authStatus.user.email})`}
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-[#0066FF] to-[#40AE71] text-[11px] font-bold text-white">
              {getMonogram(authStatus.user.name || authStatus.user.email)}
            </div>
            <div className="hidden max-w-[140px] sm:block">
              <p className="truncate text-xs font-semibold leading-tight text-white">
                {authStatus.user.name || authStatus.user.email}
              </p>
              <p className="flex items-center gap-1 text-[10px] leading-tight text-[#00FF66]">
                <CheckCircle2 size={9} />
                <span>Drive conectado</span>
              </p>
            </div>
          </Link>
        ) : (
          <Link
            to="/settings"
            className="rounded-full border border-[#0066FF]/40 bg-[#0066FF]/15 px-3.5 py-1.5 text-xs font-semibold text-[#93C5FD] transition hover:border-[#0066FF] hover:bg-[#0066FF] hover:text-white"
          >
            Conectar Drive
          </Link>
        )}
      </div>
    </header>
  );
};
