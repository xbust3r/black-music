import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  HardDrive,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import type { DriveFolder } from '../../types/api';

interface FolderCrumb {
  id: string;
  name: string;
}

interface FolderPickerModalProps {
  open: boolean;
  currentFolder: { id: string; name: string } | null;
  onClose: () => void;
  onSelected: (folder: { id: string; name: string }) => Promise<void>;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  open,
  currentFolder,
  onClose,
  onSelected,
}) => {
  const [breadcrumbs, setBreadcrumbs] = useState<FolderCrumb[]>([
    { id: 'root', name: 'Mi Unidad' },
  ]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<FolderCrumb | null>(null);

  const currentCrumb = breadcrumbs[breadcrumbs.length - 1];

  const loadFolders = useCallback(
    async (parentId: string, q: string, pageToken?: string, append = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getDriveFolders({
          parentId: q ? undefined : parentId,
          q: q || undefined,
          pageToken,
        });
        setFolders((prev) => (append ? [...prev, ...res.folders] : res.folders));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'No se pudieron cargar las carpetas de Google Drive.'
        );
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    setBreadcrumbs([{ id: 'root', name: 'Mi Unidad' }]);
    setSearchInput('');
    setActiveSearch('');
    setHighlighted(currentFolder ?? { id: 'root', name: 'Mi Unidad' });
    void loadFolders('root', '');
  }, [open, currentFolder, loadFolders]);

  if (!open) return null;

  const handleEnterFolder = (folder: DriveFolder) => {
    setActiveSearch('');
    setSearchInput('');
    const nextCrumb = { id: folder.id, name: folder.name };
    setBreadcrumbs((prev) => [...prev, nextCrumb]);
    setHighlighted(nextCrumb);
    void loadFolders(folder.id, '');
  };

  const handleJumpBreadcrumb = (index: number) => {
    const sliced = breadcrumbs.slice(0, index + 1);
    const target = sliced[sliced.length - 1];
    setBreadcrumbs(sliced);
    setActiveSearch('');
    setSearchInput('');
    setHighlighted(target);
    void loadFolders(target.id, '');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    setActiveSearch(trimmed);
    void loadFolders(currentCrumb.id, trimmed);
  };

  const handleConfirm = async () => {
    const target = highlighted ?? currentCrumb;
    setSaving(true);
    setError(null);
    try {
      await api.selectDriveFolder({ folderId: target.id, folderName: target.name });
      await onSelected(target);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la carpeta.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-picker-title"
    >
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0D1426] shadow-panel">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0066FF]/20 text-[#2B82FF]">
              <HardDrive size={18} />
            </div>
            <div>
              <h2 id="folder-picker-title" className="text-base font-semibold text-white">
                Elegir carpeta de música en Google Drive
              </h2>
              <p className="text-xs text-zinc-400">
                Se indexarán recursivamente los archivos de audio dentro de la carpeta seleccionada.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/5 hover:text-white"
            aria-label="Cerrar selector de carpeta"
          >
            <X size={18} />
          </button>
        </div>

        {/* Search + Breadcrumbs */}
        <div className="space-y-3 border-b border-white/[0.08] bg-[#080D1B] px-6 py-3.5">
          <form onSubmit={handleSearchSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Buscar carpeta por nombre en Google Drive..."
                className="w-full rounded-xl border border-white/10 bg-[#121C36] py-2 pl-9 pr-3 text-sm text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF]"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl border border-white/10 bg-[#121C36] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-[#0066FF]/60 hover:text-white"
            >
              Buscar
            </button>
            {activeSearch && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveSearch('');
                  void loadFolders(currentCrumb.id, '');
                }}
                className="rounded-xl px-3 py-2 text-xs text-zinc-400 transition hover:bg-white/5 hover:text-white"
              >
                Limpiar
              </button>
            )}
          </form>

          <nav aria-label="Ruta de carpetas" className="flex flex-wrap items-center gap-1 text-xs">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={`${crumb.id}-${idx}`}>
                  {idx > 0 && <ChevronRight size={13} className="text-zinc-600" />}
                  <button
                    type="button"
                    onClick={() => handleJumpBreadcrumb(idx)}
                    className={`rounded-md px-2 py-1 transition ${
                      isLast
                        ? 'bg-white/10 font-semibold text-white'
                        : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        </div>

        {/* Folder list */}
        <div className="min-h-[260px] flex-1 overflow-y-auto px-6 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          {loading && folders.length === 0 ? (
            <div className="flex h-48 items-center justify-center gap-2.5 text-sm text-[#9CA3AF]">
              <Loader2 size={18} className="animate-spin text-[#0066FF]" />
              <span>Consultando Google Drive...</span>
            </div>
          ) : folders.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-center">
              <FolderOpen size={30} className="mb-2 text-zinc-600" />
              <p className="text-sm font-medium text-zinc-300">
                No hay subcarpetas aquí
              </p>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                Puedes seleccionar "{currentCrumb.name}" directamente si contiene tus archivos de audio.
              </p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {folders.map((folder) => {
                const isSelected = highlighted?.id === folder.id;
                return (
                  <li
                    key={folder.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                      isSelected
                        ? 'border-[#0066FF]/60 bg-[#0066FF]/15'
                        : 'border-white/[0.06] bg-[#121C36]/65 hover:border-white/15 hover:bg-[#121C36]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setHighlighted({ id: folder.id, name: folder.name })}
                      onDoubleClick={() => handleEnterFolder(folder)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Folder
                        size={18}
                        className={isSelected ? 'text-[#2B82FF]' : 'text-[#9CA3AF]'}
                      />
                      <span className="truncate text-sm font-medium text-zinc-100">
                        {folder.name}
                      </span>
                      {isSelected && (
                        <Check size={15} className="shrink-0 text-[#00FF66]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleEnterFolder(folder)}
                      className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-400 transition hover:bg-white/10 hover:text-white"
                    >
                      Abrir
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {nextPageToken && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadFolders(currentCrumb.id, activeSearch, nextPageToken, true)}
                className="rounded-xl border border-white/10 bg-[#121C36] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-white/20 hover:text-white disabled:opacity-50"
              >
                {loading ? 'Cargando...' : 'Cargar más carpetas'}
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-[#080D1B] px-6 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
              Carpeta seleccionada
            </p>
            <p className="truncate text-sm font-semibold text-white">
              {highlighted?.name ?? currentCrumb.name}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-sm font-medium text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleConfirm}
              className="rounded-xl bg-[#0066FF] px-5 py-2 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Usar esta carpeta'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
