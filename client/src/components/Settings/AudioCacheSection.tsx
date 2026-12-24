import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Database, Download, HardDrive, Loader2, ShieldCheck, Smartphone, Trash2, Zap } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import {
  AUDIO_CACHE_LIMIT_OPTIONS,
  clearAudioCache,
  getAudioCacheMaxMb,
  getAudioCacheStats,
  setAudioCacheEnabled,
  setAudioCacheMaxMb,
  subscribeAudioCache,
  type AudioCacheMaxMb,
  type AudioCacheStats,
} from '../../utils/audioCache';
import { formatBytes } from '../../utils/format';

function formatLimitLabel(mb: AudioCacheMaxMb): string {
  if (mb === 0) return 'Ilimitado';
  if (mb >= 1024) return `${mb / 1024} GB`;
  return `${mb} MB`;
}

export const AudioCacheSection: React.FC = () => {
  const { showToast } = useLibrary();
  const { canInstall, isInstalled, isIos, promptInstall } = usePwaInstall();

  const [stats, setStats] = useState<AudioCacheStats>(() => ({
    count: 0,
    totalBytes: 0,
    maxBytes: getAudioCacheMaxMb() * 1024 * 1024,
    enabled: true,
    savedBytes: 0,
  }));
  const [selectedMaxMb, setSelectedMaxMb] = useState<AudioCacheMaxMb>(getAudioCacheMaxMb);
  const [updatingLimit, setUpdatingLimit] = useState(false);
  const [clearing, setClearing] = useState(false);

  const refreshStats = useCallback(async () => {
    const next = await getAudioCacheStats();
    setStats(next);
    setSelectedMaxMb(getAudioCacheMaxMb());
  }, []);

  useEffect(() => {
    void refreshStats();
    const unsubscribe = subscribeAudioCache(() => {
      void refreshStats();
    });
    return unsubscribe;
  }, [refreshStats]);

  const handleToggleEnabled = () => {
    const nextEnabled = !stats.enabled;
    setAudioCacheEnabled(nextEnabled);
    showToast(
      nextEnabled
        ? 'Caché local de audio activada para ahorrar ancho de banda.'
        : 'Caché local desactivada. Las pistas se transmitirán directamente.',
      'info'
    );
  };

  const handleSelectLimit = async (mb: AudioCacheMaxMb) => {
    if (updatingLimit || mb === selectedMaxMb) return;
    setUpdatingLimit(true);
    try {
      setSelectedMaxMb(mb);
      await setAudioCacheMaxMb(mb);
      showToast(`Límite de caché ajustado a ${formatLimitLabel(mb)}.`, 'info');
    } finally {
      setUpdatingLimit(false);
    }
  };

  const handleClearCache = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await clearAudioCache({ clearOfflineSnapshot: false });
      showToast('Caché local de audio vaciada correctamente.', 'success');
    } finally {
      setClearing(false);
    }
  };

  const isUnlimited = selectedMaxMb === 0 || stats.maxBytes === 0;
  const usagePercent =
    !isUnlimited && stats.maxBytes > 0
      ? Math.min(100, Math.round((stats.totalBytes / stats.maxBytes) * 100))
      : 0;

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/85 p-6 space-y-5 backdrop-blur-sm">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0066FF]/20 text-[#2B82FF]">
            <Database size={18} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">
              Caché local de audio (Ahorro de ancho de banda)
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Descarga cada canción 1 sola vez (≤ 25 MB) y reprodúcela al instante con 0 KB de
              tráfico en futuras escuchas.
            </p>
          </div>
        </div>

        {/* Toggle Switch */}
        <button
          type="button"
          role="switch"
          aria-checked={stats.enabled}
          onClick={handleToggleEnabled}
          className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#050811] px-3.5 py-2 transition hover:border-[#0066FF]/50"
        >
          <span className="text-xs font-medium text-zinc-200">
            Activar caché local en este dispositivo
          </span>
          <span
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              stats.enabled ? 'bg-[#0066FF]' : 'bg-white/15'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                stats.enabled ? 'translate-x-4' : 'translate-x-1'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Live Usage & Savings Panel */}
      <div className="rounded-xl border border-white/[0.08] bg-[#050811] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <HardDrive size={14} className="text-[#2B82FF]" />
            <span>
              {stats.count} {stats.count === 1 ? 'canción' : 'canciones'} en caché ·{' '}
              <span className="font-mono text-[#93C5FD]">{formatBytes(stats.totalBytes)}</span>
              {isUnlimited ? (
                <span className="text-zinc-400"> (Ilimitado)</span>
              ) : (
                <>
                  {' '}
                  de{' '}
                  <span className="font-mono text-zinc-300">{formatLimitLabel(selectedMaxMb)}</span>
                </>
              )}
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00FF66]/35 bg-[#00FF66]/10 px-3 py-1 text-[11px] font-semibold text-[#00FF66]">
            <Zap size={12} />
            <span>
              Ahorro acumulado: {formatBytes(stats.savedBytes)} sin gastar tráfico del hosting
            </span>
          </span>
        </div>

        {/* Usage Progress Bar */}
        <div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#121C36]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#0066FF] to-[#00FF66] transition-[width] duration-300"
              style={{ width: isUnlimited ? (stats.totalBytes > 0 ? '100%' : '0%') : `${usagePercent}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#9CA3AF]">
            <span>
              {isUnlimited
                ? 'Modo ilimitado activo (sujeto a la cuota disponible de tu navegador)'
                : `Espacio utilizado en IndexedDB (${usagePercent}%)`}
            </span>
            <span>
              {isUnlimited
                ? 'Libera espacio automáticamente si el navegador alcanza su cuota'
                : 'Evicción automática LRU por uso reciente'}
            </span>
          </div>
        </div>

        {/* Limit Selector Pills & Clear Button */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[#9CA3AF]">Límite máximo:</span>
            {AUDIO_CACHE_LIMIT_OPTIONS.map((mb) => {
              const active = selectedMaxMb === mb;
              return (
                <button
                  key={mb}
                  type="button"
                  disabled={updatingLimit}
                  onClick={() => void handleSelectLimit(mb)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    active
                      ? 'bg-[#0066FF] text-white shadow-glow'
                      : 'border border-white/10 bg-[#0D1426] text-zinc-300 hover:border-[#0066FF]/50 hover:text-white'
                  }`}
                >
                  {formatLimitLabel(mb)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={clearing || (stats.count === 0 && stats.savedBytes === 0)}
            onClick={() => void handleClearCache()}
            className="flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {clearing ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
            <span>Vaciar caché local</span>
          </button>
        </div>
      </div>

      {/* Privacy Notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-[#0066FF]/25 bg-[#0066FF]/[0.08] px-3.5 py-3 text-xs leading-relaxed text-[#93C5FD]">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#00FF66]" />
        <p>
          El audio se guarda solo en este navegador (IndexedDB), nunca en el disco del hosting, y
          se borra automáticamente al cerrar sesión.
        </p>
      </div>

      {/* PWA Install Card / iOS Safari Tip */}
      {(canInstall || isInstalled || isIos) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#050811] px-4 py-3.5">
          <div className="flex items-start gap-2.5">
            <Smartphone size={16} className="mt-0.5 shrink-0 text-[#2B82FF]" />
            <div>
              <p className="text-xs font-semibold text-white">App Instalable (PWA Offline)</p>
              {isInstalled ? (
                <p className="mt-0.5 text-[11px] text-[#00FF66]">
                  Black Music ya está instalada como aplicación en este dispositivo.
                </p>
              ) : isIos ? (
                <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                  En iPhone/iPad: pulsa <span className="font-semibold text-zinc-200">Compartir</span>{' '}
                  → <span className="font-semibold text-zinc-200">Añadir a pantalla de inicio</span>.
                </p>
              ) : (
                <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                  Instala Black Music en tu pantalla de inicio para abrir tu biblioteca sin conexión.
                </p>
              )}
            </div>
          </div>

          {isInstalled ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00FF66]/35 bg-[#00FF66]/10 px-3 py-1 text-[11px] font-semibold text-[#00FF66]">
              <CheckCircle2 size={12} />
              <span>Instalada</span>
            </span>
          ) : canInstall ? (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0066FF] px-3.5 py-2 text-xs font-semibold text-white shadow-glow transition hover:bg-[#2B82FF]"
            >
              <Download size={13} />
              <span>Instalar App</span>
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
};
