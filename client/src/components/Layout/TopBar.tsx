import React, { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { FOCUS_SEARCH_EVENT } from '../../hooks/useKeyboardShortcuts';
import type { ViewportLayout } from '../../hooks/useViewportLayout';
import { getMonogram } from '../../utils/format';

interface TopBarProps {
  layout?: ViewportLayout;
}

export const TopBar: React.FC<TopBarProps> = ({ layout = 'desktop' }) => {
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
  const isLandscapePhone = layout === 'mobile-landscape';
  const isPortraitPhone = layout === 'mobile-portrait';

  const historyIdx =
    typeof window !== 'undefined' &&
    typeof (window.history.state as { idx?: unknown } | null)?.idx === 'number'
      ? ((window.history.state as { idx: number }).idx)
      : 0;
  const canGoBack = historyIdx > 0;
  const hasNestedLocation =
    location.pathname !== '/' || Boolean(location.search && location.search !== '?');

  const handleGoBack = () => {
    if (canGoBack) {
      navigate(-1);
      return;
    }
    if (location.pathname === '/library' && location.search) {
      const params = new URLSearchParams(location.search);
      const mode = params.get('mode');
      const artist = params.get('artist');
      const album = params.get('album');
      if (mode === 'artist' && artist && album) {
        navigate(`/library?mode=artist&artist=${encodeURIComponent(artist)}`);
        return;
      }
      if (mode === 'artist' && artist) {
        navigate('/library?mode=artist');
        return;
      }
      if (mode === 'album' && album) {
        navigate('/library?mode=album');
        return;
      }
      navigate('/library');
      return;
    }
    navigate('/');
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (value.trim() && location.pathname !== '/library') {
      navigate('/library');
    }
  };

  return (
    <header
      className={`flex shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#050811]/85 backdrop-blur-xl ${
        isLandscapePhone
          ? 'h-11 gap-2 px-3 pr-[max(0.75rem,env(safe-area-inset-right))]'
          : isPortraitPhone
            ? 'h-14 gap-2 px-3'
            : 'h-16 gap-4 px-6'
      }`}
    >
      {/* Left: Apple Music / Spotify Back & Forward navigation + Instant search */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {isPortraitPhone ? (
          (canGoBack || hasNestedLocation) && (
            <button
              type="button"
              onClick={handleGoBack}
              aria-label="Volver"
              title="Volver"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#0D1426] text-zinc-200 transition active:scale-95 hover:border-[#0066FF]/50 hover:text-white"
            >
              <ChevronLeft size={18} />
            </button>
          )
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleGoBack}
              disabled={!canGoBack && !hasNestedLocation}
              aria-label="Atrás"
              title="Atrás"
              className={`flex items-center justify-center rounded-full border border-white/[0.08] bg-[#0D1426]/90 text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white disabled:cursor-not-allowed disabled:opacity-35 ${
                isLandscapePhone ? 'h-7 w-7' : 'h-8 w-8'
              }`}
            >
              <ChevronLeft size={isLandscapePhone ? 15 : 17} />
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              aria-label="Adelante"
              title="Adelante"
              className={`flex items-center justify-center rounded-full border border-white/[0.08] bg-[#0D1426]/90 text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white ${
                isLandscapePhone ? 'h-7 w-7' : 'h-8 w-8'
              }`}
            >
              <ChevronRight size={isLandscapePhone ? 15 : 17} />
            </button>
          </div>
        )}

        <div className={`relative flex-1 ${isLandscapePhone ? 'max-w-sm' : 'max-w-md'}`}>
          <Search
            size={isLandscapePhone ? 14 : 16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder={
              isPortraitPhone || isLandscapePhone
                ? 'Buscar música, artistas...'
                : 'Buscar canciones, artistas o álbumes...'
            }
            aria-label="Buscar en tu biblioteca"
            className={`w-full rounded-full border border-white/[0.08] bg-[#0D1426]/85 text-white placeholder-[#9CA3AF]/75 outline-none transition focus:border-[#0066FF] focus:bg-[#121C36] ${
              isLandscapePhone
                ? 'py-1.5 pl-8 pr-8 text-xs'
                : 'py-2 pl-9 pr-10 text-sm sm:pl-10 sm:pr-12'
            }`}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#9CA3AF] transition hover:text-white"
              aria-label="Limpiar búsqueda"
            >
              <X size={14} />
            </button>
          ) : !isLandscapePhone && !isPortraitPhone ? (
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-white/10 bg-[#050811] px-1.5 py-0.5 font-mono text-[10px] text-[#9CA3AF] sm:inline-block">
              /
            </kbd>
          ) : null}
        </div>
      </div>

      {/* Right status pills */}
      <div className={`flex shrink-0 items-center ${isLandscapePhone ? 'gap-2' : 'gap-2.5 sm:gap-3'}`}>
        {offlineMode ? (
          <div
            className={`flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 font-semibold text-amber-200 ${
              isLandscapePhone ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
            }`}
          >
            <WifiOff size={12} className="text-amber-300" />
            <span className={isPortraitPhone || isLandscapePhone ? 'hidden sm:inline' : ''}>
              Sin conexión · Modo Offline
            </span>
            <span className={isPortraitPhone || isLandscapePhone ? 'sm:hidden' : 'hidden'}>
              Offline
            </span>
          </div>
        ) : (
          <>
            {!backendOnline && !demoMode && !isLandscapePhone && (
              <div className="hidden items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 sm:flex">
                <CloudOff size={13} />
                <span>Servidor desconectado</span>
              </div>
            )}

            {demoMode ? (
              <div
                className={`flex items-center gap-1.5 rounded-full border border-[#00FF66]/35 bg-[#00FF66]/10 font-semibold text-[#00FF66] ${
                  isLandscapePhone ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
                }`}
              >
                <Sparkles size={12} />
                <span>{isLandscapePhone || isPortraitPhone ? 'Demo' : 'Modo Demo Activo'}</span>
              </div>
            ) : isSyncing ? (
              <div className="flex items-center gap-1.5">
                <div
                  className={`flex items-center gap-1.5 rounded-full border border-[#0066FF]/40 bg-[#0066FF]/15 font-medium text-[#93C5FD] ${
                    isLandscapePhone ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
                  }`}
                >
                  <Loader2 size={13} className="animate-spin text-[#0066FF]" />
                  {isLandscapePhone || isPortraitPhone ? (
                    <span>{syncStatus.filesFound}</span>
                  ) : (
                    <span>
                      Sincronizando · {syncStatus.filesFound} pistas ({syncStatus.foldersScanned} carpetas)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={cancellingSync}
                  onClick={() => void cancelSync()}
                  title="Detener sincronización"
                  className={`flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50 ${
                    isLandscapePhone ? 'px-2 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
                  }`}
                >
                  {cancellingSync ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Square size={10} className="fill-current" />
                  )}
                  <span>Detener</span>
                </button>
              </div>
            ) : canSync ? (
              <button
                type="button"
                onClick={() => void startSync()}
                className={`flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0D1426] font-medium text-[#F3F4F6] transition hover:border-[#0066FF]/60 hover:bg-[#121C36] hover:text-white ${
                  isLandscapePhone ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs sm:px-3.5'
                }`}
                title={`Sincronizar carpeta: ${authStatus.selectedFolder?.name ?? ''}`}
              >
                <RefreshCw size={13} className="text-[#2B82FF]" />
                {!isPortraitPhone && (
                  <span>
                    {syncStatus.status === 'cancelled'
                      ? isLandscapePhone
                        ? 'Reanudar'
                        : 'Volver a sincronizar'
                      : 'Sincronizar'}
                  </span>
                )}
              </button>
            ) : null}
          </>
        )}

        {/* User badge (local monogram — zero external images) */}
        {authStatus.authenticated && authStatus.user ? (
          <Link
            to="/settings"
            className={`flex items-center rounded-full border border-white/[0.08] bg-[#0D1426] transition hover:border-[#0066FF]/45 hover:bg-[#121C36] ${
              isLandscapePhone || isPortraitPhone ? 'p-1' : 'gap-2.5 py-1 pl-1.5 pr-3.5'
            }`}
            title={`${authStatus.user.name} (${authStatus.user.email})`}
          >
            <div
              className={`flex items-center justify-center rounded-full bg-gradient-to-br from-[#0066FF] to-[#40AE71] font-bold text-white ${
                isLandscapePhone ? 'h-6 w-6 text-[10px]' : 'h-7 w-7 text-[11px]'
              }`}
            >
              {getMonogram(authStatus.user.name || authStatus.user.email)}
            </div>
            {!isLandscapePhone && !isPortraitPhone && (
              <div className="hidden max-w-[140px] sm:block">
                <p className="truncate text-xs font-semibold leading-tight text-white">
                  {authStatus.user.name || authStatus.user.email}
                </p>
                <p className="flex items-center gap-1 text-[10px] leading-tight text-[#00FF66]">
                  <CheckCircle2 size={9} />
                  <span>Drive conectado</span>
                </p>
              </div>
            )}
          </Link>
        ) : (
          <Link
            to="/settings"
            className={`rounded-full border border-[#0066FF]/40 bg-[#0066FF]/15 font-semibold text-[#93C5FD] transition hover:border-[#0066FF] hover:bg-[#0066FF] hover:text-white ${
              isLandscapePhone ? 'px-2.5 py-1 text-[11px]' : 'px-3.5 py-1.5 text-xs'
            }`}
          >
            {isLandscapePhone ? 'Drive' : 'Conectar Drive'}
          </Link>
        )}
      </div>
    </header>
  );
};
