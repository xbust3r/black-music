import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: ReadonlyArray<{
  title: string;
  items: ReadonlyArray<{ keys: string[]; label: string }>;
}> = [
  {
    title: 'Reproducción',
    items: [
      { keys: ['Espacio'], label: 'Reproducir / Pausar' },
      { keys: ['←', '→'], label: 'Retroceder / Avanzar 5 s' },
      { keys: ['Shift', '→'], label: 'Siguiente canción (o N)' },
      { keys: ['Shift', '←'], label: 'Canción anterior (o P)' },
      { keys: ['S'], label: 'Alternar modo aleatorio' },
      { keys: ['R'], label: 'Cambiar modo de repetición' },
    ],
  },
  {
    title: 'Volumen y biblioteca',
    items: [
      { keys: ['↑', '↓'], label: 'Subir / Bajar volumen (±5%)' },
      { keys: ['M'], label: 'Silenciar / Activar sonido' },
      { keys: ['L'], label: 'Añadir o quitar canción actual de favoritos' },
      { keys: ['Q'], label: 'Abrir / Cerrar cola de reproducción' },
      { keys: ['/'], label: 'Buscar en tu biblioteca (o Ctrl/⌘ + K)' },
      { keys: ['?'], label: 'Mostrar / Ocultar atajos de teclado' },
      { keys: ['Esc'], label: 'Cerrar ventana o panel activo' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-3xl border border-white/10 bg-[#0D1426] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0066FF]/20 text-[#2B82FF]">
              <Keyboard size={17} />
            </div>
            <div>
              <h2 id="shortcuts-modal-title" className="text-base font-bold text-white">
                Atajos de teclado
              </h2>
              <p className="text-[11px] text-[#9CA3AF]">
                Controla Black Music al instante sin levantar las manos
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
            aria-label="Cerrar atajos de teclado"
          >
            <X size={18} />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-6 overflow-y-auto px-6 py-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                {group.title}
              </h3>
              <div className="space-y-2">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-[#121C36]/70 px-3.5 py-2.5"
                  >
                    <span className="text-xs text-zinc-200">{item.label}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.keys.map((key) => (
                        <kbd
                          key={key}
                          className="rounded-md border border-white/15 bg-[#050811] px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-200 shadow-sm"
                        >
                          {key}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
