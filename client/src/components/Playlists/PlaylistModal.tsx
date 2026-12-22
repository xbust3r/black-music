import React, { useEffect, useState } from 'react';
import { Check, Music2, X } from 'lucide-react';
import { ApiError } from '../../api/client';
import type { Playlist } from '../../types/api';
import { PLAYLIST_COLORS } from '../../utils/artwork';

interface PlaylistModalProps {
  open: boolean;
  initialPlaylist?: Playlist | null;
  onClose: () => void;
  onSubmit: (payload: { name: string; description: string; coverColor: string }) => Promise<void>;
}

export const PlaylistModal: React.FC<PlaylistModalProps> = ({
  open,
  initialPlaylist = null,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [coverColor, setCoverColor] = useState(PLAYLIST_COLORS[0].hex);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initialPlaylist?.name ?? '');
    setDescription(initialPlaylist?.description ?? '');
    setCoverColor(initialPlaylist?.coverColor ?? PLAYLIST_COLORS[0].hex);
    setError(null);
    setSaving(false);
  }, [open, initialPlaylist]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Escribe un nombre para la playlist.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmed,
        description: description.trim(),
        coverColor,
      });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la playlist.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="playlist-modal-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-[#0D1426] shadow-panel">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#050811]"
              style={{ backgroundColor: coverColor }}
            >
              <Music2 size={16} />
            </div>
            <h2 id="playlist-modal-title" className="text-base font-semibold text-white">
              {initialPlaylist ? 'Editar playlist' : 'Nueva playlist'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/5 hover:text-white"
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          <div>
            <label htmlFor="pl-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
              Nombre
            </label>
            <input
              id="pl-name"
              type="text"
              maxLength={80}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Sesiones Nocturnas"
              className="w-full rounded-xl border border-white/10 bg-[#121C36] px-3.5 py-2.5 text-sm text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF]"
            />
          </div>

          <div>
            <label htmlFor="pl-desc" className="mb-1.5 block text-xs font-medium text-zinc-300">
              Descripción (opcional)
            </label>
            <textarea
              id="pl-desc"
              rows={3}
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe el ambiente o género de esta colección..."
              className="w-full resize-none rounded-xl border border-white/10 bg-[#121C36] px-3.5 py-2.5 text-sm text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF]"
            />
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-zinc-300">Color de portada</span>
            <div className="flex flex-wrap gap-2.5">
              {PLAYLIST_COLORS.map((swatch) => {
                const selected = swatch.hex.toLowerCase() === coverColor.toLowerCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    onClick={() => setCoverColor(swatch.hex)}
                    title={swatch.name}
                    aria-label={`Color ${swatch.name}`}
                    className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition ${
                      selected ? 'scale-110 border-white' : 'border-transparent hover:scale-105'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {selected && <Check size={14} className="text-black stroke-[3]" />}
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-sm font-medium text-zinc-400 transition hover:bg-white/5 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#0066FF] px-5 py-2 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:opacity-50"
            >
              {saving ? 'Guardando...' : initialPlaylist ? 'Guardar cambios' : 'Crear playlist'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
