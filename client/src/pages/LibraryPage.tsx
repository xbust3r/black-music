import React, { useDeferredValue, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { ArrowDown, ArrowUp, Disc3, Play, Shuffle, User, X } from 'lucide-react';
import type { AppShellOutletContext } from '../components/Layout/AppShell';
import { TrackTable } from '../components/Library/TrackTable';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import type { SortOrder, TrackSortField } from '../types/api';
import { formatTotalDuration } from '../utils/format';

type FilterMode = 'all' | 'artist' | 'album';

export const LibraryPage: React.FC = () => {
  const { openNewPlaylistModal } = useOutletContext<AppShellOutletContext>();
  const { tracks, searchQuery, setSearchQuery } = useLibrary();
  const { playList } = usePlayer();

  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [sortField, setSortField] = useState<TrackSortField>('title');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const artists = useMemo(() => {
    const counts = new Map<string, number>();
    for (const track of tracks) {
      const key = track.artist || 'Artista desconocido';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [tracks]);

  const albums = useMemo(() => {
    const counts = new Map<string, { artist: string; count: number }>();
    for (const track of tracks) {
      const key = track.album || 'Sin álbum';
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { artist: track.artist, count: 1 });
      }
    }
    return Array.from(counts.entries())
      .map(([name, info]) => ({ name, artist: info.artist, count: info.count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [tracks]);

  const filteredTracks = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const list = tracks.filter((track) => {
      if (filterMode === 'artist' && selectedArtist) {
        if ((track.artist || 'Artista desconocido') !== selectedArtist) return false;
      }
      if (filterMode === 'album' && selectedAlbum) {
        if ((track.album || 'Sin álbum') !== selectedAlbum) return false;
      }
      if (q) {
        const hay = `${track.title} ${track.artist} ${track.album} ${track.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortOrder === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField) {
        case 'artist':
          return a.artist.localeCompare(b.artist, 'es') * dir;
        case 'album':
          return a.album.localeCompare(b.album, 'es') * dir;
        case 'playCount':
          return (a.playCount - b.playCount) * dir;
        case 'recent': {
          const tA = a.lastPlayedAt ? Date.parse(a.lastPlayedAt) : 0;
          const tB = b.lastPlayedAt ? Date.parse(b.lastPlayedAt) : 0;
          return (tA - tB) * dir;
        }
        case 'title':
        default:
          return a.title.localeCompare(b.title, 'es') * dir;
      }
    });
  }, [tracks, deferredSearchQuery, filterMode, selectedArtist, selectedAlbum, sortField, sortOrder]);

  const totalDurationMs = useMemo(
    () => filteredTracks.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
    [filteredTracks]
  );

  const handleSortChange = (field: TrackSortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'playCount' || field === 'recent' ? 'desc' : 'asc');
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Biblioteca</h1>
          <p className="mt-1 text-sm text-zinc-400">
            {filteredTracks.length} {filteredTracks.length === 1 ? 'canción' : 'canciones'} ·{' '}
            {formatTotalDuration(totalDurationMs)}
            {searchQuery.trim() ? ` · Filtrando por "${searchQuery.trim()}"` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {filteredTracks.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => playList(filteredTracks, 0)}
                className="flex items-center gap-2 rounded-full bg-[#0066FF] px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
              >
                <Play size={15} className="fill-current" />
                <span>Reproducir</span>
              </button>
              <button
                type="button"
                onClick={() => playList(filteredTracks, 0, { shuffle: true })}
                className="flex items-center gap-2 rounded-full border border-white/10 bg-[#0D1426] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
              >
                <Shuffle size={15} />
                <span>Aleatorio</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filter chips & Sort bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'Todas' },
              { id: 'artist', label: 'Por Artista' },
              { id: 'album', label: 'Por Álbum' },
            ] as const
          ).map((chip) => {
            const active = filterMode === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setFilterMode(chip.id);
                  if (chip.id !== 'artist') setSelectedArtist(null);
                  if (chip.id !== 'album') setSelectedAlbum(null);
                }}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0066FF] text-white shadow-glow'
                    : 'border border-white/10 bg-[#0D1426] text-zinc-300 hover:border-[#0066FF]/50 hover:text-white'
                }`}
              >
                {chip.label}
              </button>
            );
          })}

          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="flex items-center gap-1 rounded-full border border-[#0066FF]/45 bg-[#0066FF]/15 px-3 py-1.5 text-xs font-medium text-[#93C5FD]"
            >
              <span>"{searchQuery.trim()}"</span>
              <X size={12} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="library-sort" className="text-xs text-[#9CA3AF]">
            Ordenar por:
          </label>
          <select
            id="library-sort"
            value={sortField}
            onChange={(e) => handleSortChange(e.target.value as TrackSortField)}
            className="rounded-xl border border-white/10 bg-[#0D1426] px-3 py-1.5 text-xs font-medium text-zinc-200 outline-none focus:border-[#0066FF]"
          >
            <option value="title">Título</option>
            <option value="artist">Artista</option>
            <option value="album">Álbum</option>
            <option value="playCount">Más escuchadas</option>
            <option value="recent">Recientes</option>
          </select>
          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0D1426] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#0066FF]/50 hover:bg-[#121C36] hover:text-white"
            title={sortOrder === 'asc' ? 'Orden ascendente (cambiar a descendente)' : 'Orden descendente (cambiar a ascendente)'}
            aria-label={sortOrder === 'asc' ? 'Cambiar a orden descendente' : 'Cambiar a orden ascendente'}
          >
            {sortOrder === 'asc' ? (
              <>
                <ArrowUp size={13} className="text-[#2B82FF]" />
                <span>Asc</span>
              </>
            ) : (
              <>
                <ArrowDown size={13} className="text-[#2B82FF]" />
                <span>Desc</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Sub-filter shelf when filtering by Artist or Album */}
      {filterMode === 'artist' && artists.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedArtist(null)}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              selectedArtist === null
                ? 'bg-[#0066FF] font-semibold text-white'
                : 'border border-white/[0.08] bg-[#0D1426] text-zinc-300 hover:bg-[#121C36]'
            }`}
          >
            Todos los artistas ({artists.length})
          </button>
          {artists.map((artist) => {
            const active = selectedArtist === artist.name;
            return (
              <button
                key={artist.name}
                type="button"
                onClick={() => setSelectedArtist(active ? null : artist.name)}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-[#0066FF] font-semibold text-white'
                    : 'border border-white/[0.08] bg-[#0D1426] text-zinc-300 hover:bg-[#121C36]'
                }`}
              >
                <User size={12} />
                <span>{artist.name}</span>
                <span className="opacity-70">({artist.count})</span>
              </button>
            );
          })}
        </div>
      )}

      {filterMode === 'album' && albums.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedAlbum(null)}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              selectedAlbum === null
                ? 'bg-[#0066FF] font-semibold text-white'
                : 'border border-white/[0.08] bg-[#0D1426] text-zinc-300 hover:bg-[#121C36]'
            }`}
          >
            Todos los álbumes ({albums.length})
          </button>
          {albums.map((album) => {
            const active = selectedAlbum === album.name;
            return (
              <button
                key={album.name}
                type="button"
                onClick={() => setSelectedAlbum(active ? null : album.name)}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-[#0066FF] font-semibold text-white'
                    : 'border border-white/[0.08] bg-[#0D1426] text-zinc-300 hover:bg-[#121C36]'
                }`}
              >
                <Disc3 size={12} />
                <span>{album.name}</span>
                <span className="opacity-70">({album.count})</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main track table */}
      <TrackTable
        tracks={filteredTracks}
        sortField={sortField}
        sortOrder={sortOrder}
        onSortChange={handleSortChange}
        onOpenNewPlaylist={(track) => openNewPlaylistModal(track)}
        emptyTitle={
          searchQuery.trim() ? 'Sin resultados para tu búsqueda' : 'Tu biblioteca está vacía'
        }
        emptySubtitle={
          searchQuery.trim()
            ? 'Prueba con otro término o limpia el filtro.'
            : 'Conecta tu carpeta de Google Drive en Configuración o activa el Modo Demo en la barra lateral.'
        }
      />
    </div>
  );
};
