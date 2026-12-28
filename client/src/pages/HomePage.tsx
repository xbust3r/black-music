import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  Disc3,
  Download,
  HardDrive,
  Heart,
  Play,
  Settings,
  Shuffle,
  Sparkles,
  User,
} from 'lucide-react';
import { TrackArtwork } from '../components/Player/TrackArtwork';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { useViewportLayout } from '../hooks/useViewportLayout';
import { formatDuration, formatRelativeTime, formatTotalDuration, getGreeting } from '../utils/format';

export const HomePage: React.FC = () => {
  const { authStatus, tracks, history, playlists, stats, demoMode, setDemoMode } = useLibrary();
  const { currentTrack, isPlaying, cachedTrackIds, playTrack, playList, togglePlay } = usePlayer();
  const viewportLayout = useViewportLayout();
  const isLandscapePhone = viewportLayout === 'mobile-landscape';

  const favoriteTracks = tracks.filter((t) => t.isFavorite).slice(0, 6);
  const downloadedCount = tracks.reduce(
    (acc, t) => (!t.isDemo && cachedTrackIds.has(t.id) ? acc + 1 : acc),
    0
  );
  const recentItems = history.slice(0, 6);
  const needsSetup = !demoMode && (!authStatus.authenticated || !authStatus.selectedFolder);

  return (
    <div className={`mx-auto max-w-6xl ${isLandscapePhone ? 'space-y-4 pb-4' : 'space-y-7 pb-8'}`}>
      {/* Hero Greeting */}
      <section className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-[#2B82FF]">
            {demoMode ? 'Sesión de demostración local' : 'saenz.pe · Reproductor privado'}
          </p>
          <h1
            className={`mt-1 font-bold tracking-tight text-white ${
              isLandscapePhone ? 'text-xl' : 'text-2xl sm:text-3xl'
            }`}
          >
            {getGreeting()}
            {authStatus.user?.name ? `, ${authStatus.user.name.split(' ')[0]}` : ''}
          </h1>
          {!isLandscapePhone && (
            <p className="mt-1 text-sm text-[#9CA3AF]">
              Streaming directo desde tu Google Drive sin servidores externos ni telemetría.
            </p>
          )}
        </div>

        {tracks.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => playList(tracks, 0)}
              className={`flex items-center gap-2 rounded-full bg-[#0066FF] font-semibold text-white shadow-glow transition hover:scale-[1.02] hover:bg-[#2B82FF] active:scale-95 ${
                isLandscapePhone ? 'px-4 py-1.5 text-xs' : 'px-5 py-2.5 text-sm'
              }`}
            >
              <Play size={isLandscapePhone ? 14 : 16} className="fill-current" />
              <span>Reproducir todo</span>
            </button>
            <button
              type="button"
              onClick={() => playList(tracks, 0, { shuffle: true })}
              className={`flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426] font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white ${
                isLandscapePhone ? 'px-3.5 py-1.5 text-xs' : 'px-4 py-2.5 text-sm'
              }`}
            >
              <Shuffle size={isLandscapePhone ? 13 : 15} />
              <span>Aleatorio</span>
            </button>
          </div>
        )}
      </section>

      {/* Quick Setup Banner if Drive is not connected yet */}
      {needsSetup && (
        <section className="relative overflow-hidden rounded-2xl border border-[#0066FF]/30 bg-gradient-to-br from-[#0A1E45] via-[#0D1426] to-[#0D1426] p-6 shadow-panel">
          <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#0066FF]/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-12 left-1/3 h-36 w-36 rounded-full bg-[#00FF66]/10 blur-3xl" />
          <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
            <div className="max-w-2xl space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#0066FF]/40 bg-[#0066FF]/15 px-3 py-1 text-xs font-semibold text-[#93C5FD]">
                <HardDrive size={13} className="text-[#00FF66]" />
                <span>
                  {!authStatus.configured
                    ? 'Paso inicial · Conecta tu Google Drive privado'
                    : !authStatus.authenticated
                      ? 'Autorización pendiente · Inicia sesión con Google'
                      : 'Casi listo · Elige tu carpeta de música'}
                </span>
              </div>
              <h2 className="text-xl font-bold text-white">
                Escucha toda tu colección privada con la identidad de saenz.pe
              </h2>
              <p className="text-sm leading-relaxed text-zinc-300">
                Configura tu cliente OAuth en menos de 2 minutos para transmitir audio de Google
                Drive con cifrado AES-256-GCM en tu servidor privado, o activa el{' '}
                <span className="font-semibold text-white">Modo Demo</span> ahora mismo para probar
                el reproductor sin cuentas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/settings"
                className="flex items-center gap-2 rounded-xl bg-[#0066FF] px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
              >
                <Settings size={16} />
                <span>Configurar Google Drive</span>
              </Link>
              <button
                type="button"
                onClick={() => setDemoMode(true)}
                className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/[0.12]"
              >
                <Sparkles size={16} className="text-[#00FF66]" />
                <span>Probar Modo Demo</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Apple Music / Spotify-inspired Direct Library Shortcuts */}
      <section
        className={`grid gap-3 ${
          isLandscapePhone ? 'grid-cols-5' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
        }`}
      >
        <Link
          to="/library?mode=artist"
          className={`group rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 backdrop-blur-sm transition hover:border-[#0066FF]/45 hover:bg-[#121C36] ${
            isLandscapePhone ? 'p-3' : 'p-4'
          }`}
        >
          <div className="flex items-center justify-between text-[#9CA3AF]">
            <span className="text-xs font-medium group-hover:text-white">Artistas</span>
            <User size={15} className="text-[#2B82FF]" />
          </div>
          <p className={`mt-1.5 font-mono font-bold text-white ${isLandscapePhone ? 'text-xl' : 'text-2xl'}`}>
            {stats.totalArtists}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-[#9CA3AF]">Explorar discografías</p>
        </Link>

        <Link
          to="/library?mode=album"
          className={`group rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 backdrop-blur-sm transition hover:border-[#0066FF]/45 hover:bg-[#121C36] ${
            isLandscapePhone ? 'p-3' : 'p-4'
          }`}
        >
          <div className="flex items-center justify-between text-[#9CA3AF]">
            <span className="text-xs font-medium group-hover:text-white">Álbumes</span>
            <Disc3 size={15} className="text-[#2A78B6]" />
          </div>
          <p className={`mt-1.5 font-mono font-bold text-white ${isLandscapePhone ? 'text-xl' : 'text-2xl'}`}>
            {stats.totalAlbums}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-[#9CA3AF]">
            {stats.totalTracks} canciones totales
          </p>
        </Link>

        <Link
          to="/downloads"
          className={`group rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 backdrop-blur-sm transition hover:border-[#00FF66]/45 hover:bg-[#121C36] ${
            isLandscapePhone ? 'p-3' : 'p-4'
          }`}
        >
          <div className="flex items-center justify-between text-[#9CA3AF]">
            <span className="text-xs font-medium group-hover:text-white">Descargadas</span>
            <Download size={15} className="text-[#00FF66]" />
          </div>
          <p className={`mt-1.5 font-mono font-bold text-white ${isLandscapePhone ? 'text-xl' : 'text-2xl'}`}>
            {downloadedCount}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-[#9CA3AF]">En caché local</p>
        </Link>

        <Link
          to="/favorites"
          className={`group rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 backdrop-blur-sm transition hover:border-[#00FF66]/40 hover:bg-[#121C36] ${
            isLandscapePhone ? 'p-3' : 'p-4'
          }`}
        >
          <div className="flex items-center justify-between text-[#9CA3AF]">
            <span className="text-xs font-medium group-hover:text-white">Favoritos</span>
            <Heart size={15} className="text-[#00FF66]" />
          </div>
          <p className={`mt-1.5 font-mono font-bold text-white ${isLandscapePhone ? 'text-xl' : 'text-2xl'}`}>
            {stats.totalFavorites}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-[#9CA3AF]">Tus pistas favoritas</p>
        </Link>

        <Link
          to="/recent"
          className={`group rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 backdrop-blur-sm transition hover:border-[#0066FF]/45 hover:bg-[#121C36] ${
            isLandscapePhone ? 'p-3' : 'p-4'
          }`}
        >
          <div className="flex items-center justify-between text-[#9CA3AF]">
            <span className="text-xs font-medium group-hover:text-white">Recientes</span>
            <Clock size={15} className="text-[#40AE71]" />
          </div>
          <p className={`mt-1.5 font-mono font-bold text-white ${isLandscapePhone ? 'text-xl' : 'text-2xl'}`}>
            {formatTotalDuration(stats.totalDurationMs)}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-[#9CA3AF]">
            Sync: {demoMode ? 'Local Demo' : formatRelativeTime(stats.lastSyncAt)}
          </p>
        </Link>
      </section>

      {/* Recently Played Shelf */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Escuchado recientemente</h2>
          <Link
            to="/recent"
            className="flex items-center gap-1 text-xs font-semibold text-[#9CA3AF] transition hover:text-white"
          >
            <span>Ver todo</span>
            <ArrowRight size={14} />
          </Link>
        </div>

        {recentItems.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/70 px-6 py-10 text-center">
            <p className="text-sm text-[#9CA3AF]">
              Aún no has reproducido pistas. Empieza desde tu Biblioteca o prueba el Modo Demo.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recentItems.map((item) => {
              const isCurrent = currentTrack?.id === item.track.id;
              const isCardPlaying = isCurrent && isPlaying;
              return (
                <button
                  key={`${item.historyId}-${item.track.id}`}
                  type="button"
                  onClick={() => {
                    if (isCurrent) {
                      togglePlay();
                    } else {
                      playTrack(
                        item.track,
                        recentItems.map((r) => r.track)
                      );
                    }
                  }}
                  className={`group flex items-center gap-3.5 rounded-xl border p-3 text-left transition ${
                    isCurrent
                      ? 'border-[#0066FF]/50 bg-[#0066FF]/15'
                      : 'border-white/[0.08] bg-[#0D1426]/80 hover:border-[#0066FF]/35 hover:bg-[#121C36]'
                  }`}
                >
                  <div className="relative">
                    <TrackArtwork
                      track={item.track}
                      size="md"
                      isPlaying={isCardPlaying}
                    />
                    <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/45 opacity-0 transition group-hover:opacity-100">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0066FF] text-white shadow-glow">
                        <Play size={14} className="ml-0.5 fill-current" />
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-semibold ${
                        isCurrent ? 'text-[#93C5FD]' : 'text-white'
                      }`}
                    >
                      {item.track.title}
                    </p>
                    <p className="truncate text-xs text-[#9CA3AF]">{item.track.artist}</p>
                    <p className="mt-1 text-[11px] text-zinc-500">
                      {formatRelativeTime(item.playedAt)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Favorites Highlights */}
      {favoriteTracks.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white">Tus favoritos destacados</h2>
            <Link
              to="/favorites"
              className="flex items-center gap-1 text-xs font-semibold text-[#9CA3AF] transition hover:text-white"
            >
              <span>Ver todos</span>
              <ArrowRight size={14} />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {favoriteTracks.map((track) => {
              const isCurrent = currentTrack?.id === track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => playTrack(track, favoriteTracks)}
                  className="group flex flex-col rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 p-3.5 text-left transition hover:border-[#0066FF]/40 hover:bg-[#121C36]"
                >
                  <div className="relative mb-3 flex aspect-square w-full items-center justify-center">
                    <TrackArtwork
                      track={track}
                      size="lg"
                      isPlaying={isCurrent && isPlaying}
                      className="!h-full !w-full"
                    />
                    <div className="absolute bottom-2 right-2 flex h-10 w-10 translate-y-2 items-center justify-center rounded-full bg-[#0066FF] text-white opacity-0 shadow-glow transition group-hover:translate-y-0 group-hover:opacity-100">
                      <Play size={16} className="ml-0.5 fill-current" />
                    </div>
                  </div>
                  <p
                    className={`truncate text-sm font-semibold ${
                      isCurrent ? 'text-[#93C5FD]' : 'text-white'
                    }`}
                  >
                    {track.title}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-[#9CA3AF]">{track.artist}</p>
                  <p className="mt-1 font-mono text-[11px] text-zinc-500">
                    {formatDuration(track.durationMs)}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Playlists preview */}
      {playlists.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold text-white">Tus playlists</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {playlists.slice(0, 4).map((pl) => (
              <Link
                key={pl.id}
                to={`/playlists/${pl.id}`}
                className="group flex items-center gap-3.5 rounded-2xl border border-white/[0.08] bg-[#0D1426]/80 p-4 transition hover:border-[#0066FF]/40 hover:bg-[#121C36]"
              >
                <div
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[#050811] shadow"
                  style={{ backgroundColor: pl.coverColor || '#0066FF' }}
                >
                  <Disc3 size={22} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white group-hover:text-[#93C5FD]">
                    {pl.name}
                  </p>
                  <p className="truncate text-xs text-[#9CA3AF]">
                    {pl.trackCount} {pl.trackCount === 1 ? 'pista' : 'pistas'}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
