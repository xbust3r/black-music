import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { usePlayer } from '../../context/PlayerContext';
import type { Track } from '../../types/api';
import { cacheMultipleTracks, MAX_SINGLE_TRACK_CACHE_BYTES } from '../../utils/audioCache';

interface OfflineDownloadButtonProps {
  tracks: Track[];
  label?: string;
}

export const OfflineDownloadButton: React.FC<OfflineDownloadButtonProps> = ({
  tracks,
  label = 'Guardar sin conexión',
}) => {
  const { offlineMode } = useOwnerAuth();
  const { demoMode, showToast } = useLibrary();
  const { cachedTrackIds } = usePlayer();

  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const eligibleTracks = useMemo(
    () =>
      tracks.filter(
        (t) =>
          !t.isDemo &&
          !t.id.startsWith('demo-') &&
          !t.streamUrl.startsWith('blob:') &&
          (t.sizeBytes === 0 || t.sizeBytes <= MAX_SINGLE_TRACK_CACHE_BYTES)
      ),
    [tracks]
  );

  const uncachedCount = useMemo(
    () => eligibleTracks.filter((t) => !cachedTrackIds.has(t.id)).length,
    [eligibleTracks, cachedTrackIds]
  );

  if (demoMode || eligibleTracks.length === 0) {
    return null;
  }

  const allCached = uncachedCount === 0;

  if (allCached && !downloading) {
    return (
      <span
        title="Todas las canciones elegibles ya están guardadas en caché local"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#00FF66]/35 bg-[#00FF66]/10 px-4 py-2 text-xs font-semibold text-[#00FF66]"
      >
        <CheckCircle2 size={14} />
        <span>Disponible sin conexión</span>
      </span>
    );
  }

  if (offlineMode) {
    return null;
  }

  const handleStart = async () => {
    if (downloading) return;
    const toDownload = eligibleTracks.filter((t) => !cachedTrackIds.has(t.id));
    if (toDownload.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setDownloading(true);
    setProgress({ done: 0, total: toDownload.length });

    try {
      const result = await cacheMultipleTracks(
        toDownload,
        (done, total) => {
          setProgress({ done, total });
        },
        controller.signal
      );

      if (controller.signal.aborted) {
        showToast(
          `Descarga cancelada (${result.cached} ${result.cached === 1 ? 'canción guardada' : 'canciones guardadas'}).`,
          'info'
        );
      } else if (result.budgetReached) {
        showToast(
          `Se alcanzó el límite de caché (${result.cached} guardadas). Aumenta el límite a 5 GB o Ilimitado en Configuración para guardar más.`,
          'info'
        );
      } else if (result.failed > 0) {
        showToast(
          `Guardadas ${result.cached} canciones sin conexión (${result.failed} no pudieron guardarse).`,
          'info'
        );
      } else {
        showToast(
          `${result.cached} ${result.cached === 1 ? 'canción guardada' : 'canciones guardadas'} para escuchar sin conexión.`,
          'success'
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setDownloading(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  if (downloading) {
    return (
      <button
        type="button"
        onClick={handleCancel}
        className="inline-flex items-center gap-2 rounded-full border border-[#0066FF]/50 bg-[#0066FF]/15 px-4 py-2 text-xs font-semibold text-[#93C5FD] transition hover:border-rose-500/45 hover:bg-rose-500/15 hover:text-rose-200"
        title="Cancelar descarga sin conexión"
      >
        <Loader2 size={14} className="animate-spin text-[#0066FF]" />
        <span>
          Guardando {progress.done}/{progress.total}...
        </span>
        <X size={13} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handleStart()}
      className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#0D1426] px-4 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-[#00FF66]/50 hover:bg-[#121C36] hover:text-white"
      title={`Descargar ${uncachedCount} ${uncachedCount === 1 ? 'canción' : 'canciones'} para escuchar sin conexión`}
    >
      <Download size={14} className="text-[#00FF66]" />
      <span>{label}</span>
    </button>
  );
};
