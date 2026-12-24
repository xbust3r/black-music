import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError, triggerOwnerAuthRequired } from '../../api/client';
import { useLibrary } from '../../context/LibraryContext';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import type { OwnerStatus, SecurityEvent } from '../../types/api';
import { formatRelativeTime } from '../../utils/format';

interface EventBadgeStyle {
  label: string;
  className: string;
}

const EVENT_BADGE_MAP: Readonly<Record<string, EventBadgeStyle>> = {
  owner_setup: {
    label: 'Cuenta creada',
    className: 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]',
  },
  setup: {
    label: 'Cuenta creada',
    className: 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]',
  },
  owner_login_success: {
    label: 'Inicio de sesión',
    className: 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]',
  },
  login_success: {
    label: 'Inicio de sesión',
    className: 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]',
  },
  owner_login_failed: {
    label: 'Intento fallido',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  login_failed: {
    label: 'Intento fallido',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  owner_login_locked: {
    label: 'Bloqueo',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
  login_locked: {
    label: 'Bloqueo',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
  rate_limited: {
    label: 'Bloqueo',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
  owner_logout: {
    label: 'Cierre de sesión',
    className: 'border-white/15 bg-white/5 text-zinc-300',
  },
  logout: {
    label: 'Cierre de sesión',
    className: 'border-white/15 bg-white/5 text-zinc-300',
  },
  owner_password_changed: {
    label: 'Cambio de contraseña',
    className: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
  },
  password_changed: {
    label: 'Cambio de contraseña',
    className: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
  },
  password_change_failed: {
    label: 'Cambio de contraseña fallido',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  owner_password_change_failed: {
    label: 'Cambio de contraseña fallido',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  owner_sessions_revoked: {
    label: 'Sesiones cerradas',
    className: 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  },
  sessions_revoked: {
    label: 'Sesiones cerradas',
    className: 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  },
  remember_token_invalid: {
    label: 'Token de sesión inválido',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  drive_connected: {
    label: 'Drive conectado',
    className: 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]',
  },
  oauth_connected: {
    label: 'Drive conectado',
    className: 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]',
  },
  drive_disconnected: {
    label: 'Drive desconectado',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  oauth_disconnected: {
    label: 'Drive desconectado',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
};

function getEventBadge(eventType: string): EventBadgeStyle {
  const key = eventType.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(EVENT_BADGE_MAP, key)) {
    return EVENT_BADGE_MAP[key];
  }
  return {
    label: eventType.replace(/[_-]+/g, ' '),
    className: 'border-white/15 bg-white/5 text-zinc-300',
  };
}

function summarizeUserAgent(ua: string): string {
  const trimmed = (ua || '').trim();
  if (!trimmed) return 'Desconocido';
  return trimmed.length > 64 ? `${trimmed.slice(0, 61)}...` : trimmed;
}

function isOwnerStatusResponse(res: OwnerStatus | { ok: boolean }): res is OwnerStatus {
  return typeof res === 'object' && res !== null && 'authenticated' in res && 'csrfToken' in res;
}

export const AccountSecuritySection: React.FC = () => {
  const ownerAuth = useOwnerAuth();
  const { showToast } = useLibrary();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [revokingMode, setRevokingMode] = useState<'others' | 'all' | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  const fetchSecurityLog = useCallback(async () => {
    if (!ownerAuth.ownerAuthEnabled || !ownerAuth.authenticated) return;
    setLoadingEvents(true);
    setEventsError(null);
    try {
      const list = await api.getSecurityLog(30);
      setEvents(list);
    } catch (err) {
      setEventsError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo cargar el registro de actividad de seguridad.'
      );
    } finally {
      setLoadingEvents(false);
    }
  }, [ownerAuth.ownerAuthEnabled, ownerAuth.authenticated]);

  useEffect(() => {
    void fetchSecurityLog();
  }, [fetchSecurityLog]);

  if (!ownerAuth.ownerAuthEnabled) {
    return null;
  }

  const handleChangePassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (changingPassword) return;

    const submittedCurrent = currentPassword;
    const submittedNew = newPassword;
    const submittedConfirm = confirmNewPassword;

    // Security baseline: ALWAYS clear password React state immediately on submit
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordFeedback(null);

    if (!submittedCurrent || !submittedNew) {
      setPasswordFeedback({
        type: 'error',
        text: 'Introduce tu contraseña actual y la nueva contraseña.',
      });
      return;
    }

    if (submittedNew.length < 10) {
      setPasswordFeedback({
        type: 'error',
        text: 'La nueva contraseña debe tener al menos 10 caracteres.',
      });
      return;
    }

    if (new TextEncoder().encode(submittedNew).length > 128) {
      setPasswordFeedback({
        type: 'error',
        text: 'La nueva contraseña no puede superar los 128 bytes.',
      });
      return;
    }

    if (submittedNew !== submittedConfirm) {
      setPasswordFeedback({
        type: 'error',
        text: 'Las nuevas contraseñas no coinciden.',
      });
      return;
    }

    setChangingPassword(true);
    try {
      const status = await api.changeOwnerPassword({
        currentPassword: submittedCurrent,
        newPassword: submittedNew,
      });
      ownerAuth.applyOwnerStatus(status);
      setPasswordFeedback({
        type: 'success',
        text: 'Contraseña actualizada correctamente. Las sesiones en otros dispositivos han sido cerradas.',
      });
      showToast('Contraseña actualizada y token de sesión rotado.', 'success');
      void fetchSecurityLog();
    } catch (err) {
      const text =
        err instanceof ApiError
          ? err.code === 'INVALID_CREDENTIALS' || err.status === 401
            ? 'La contraseña actual es incorrecta.'
            : err.message
          : 'No se pudo actualizar la contraseña.';
      setPasswordFeedback({ type: 'error', text });
      showToast(text, 'error');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleRevokeSessions = async (keepCurrent: boolean) => {
    if (revokingMode !== null) return;
    setRevokingMode(keepCurrent ? 'others' : 'all');
    try {
      const res = await api.revokeOwnerSessions(keepCurrent);
      if (isOwnerStatusResponse(res)) {
        ownerAuth.applyOwnerStatus(res);
        if (keepCurrent) {
          showToast('Se cerró la sesión en todos los demás dispositivos.', 'success');
          void fetchSecurityLog();
        }
      } else if (keepCurrent) {
        await ownerAuth.refreshOwnerStatus();
        showToast('Se cerró la sesión en todos los demás dispositivos.', 'success');
        void fetchSecurityLog();
      } else {
        triggerOwnerAuthRequired();
      }
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : 'No se pudieron revocar las sesiones activas.',
        'error'
      );
    } finally {
      setRevokingMode(null);
    }
  };

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/85 p-6 space-y-6 backdrop-blur-sm">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0066FF]/20 text-[#2B82FF]">
            <Lock size={18} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Seguridad de tu cuenta</h2>
            <p className="text-xs text-[#9CA3AF]">
              Gestiona tu contraseña privada, sesiones activas y el historial de seguridad del
              servidor.
            </p>
          </div>
        </div>
        {ownerAuth.username && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0066FF]/35 bg-[#0066FF]/15 px-3 py-1 text-[11px] font-semibold text-[#93C5FD]">
            <ShieldCheck size={12} className="text-[#00FF66]" />
            <span>Propietario: {ownerAuth.username}</span>
          </span>
        )}
      </div>

      {/* 1. Change Password */}
      <div className="rounded-xl border border-white/[0.08] bg-[#050811] p-5">
        <div className="mb-4 flex items-center gap-2">
          <KeyRound size={15} className="text-[#2B82FF]" />
          <h3 className="text-sm font-semibold text-white">Cambiar contraseña</h3>
        </div>

        {passwordFeedback && (
          <div
            role="alert"
            className={`mb-4 flex items-start gap-2.5 rounded-xl border p-3 text-xs leading-relaxed ${
              passwordFeedback.type === 'success'
                ? 'border-[#00FF66]/35 bg-[#00FF66]/10 text-emerald-100'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-100'
            }`}
          >
            {passwordFeedback.type === 'success' ? (
              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#00FF66]" />
            ) : (
              <AlertCircle size={15} className="mt-0.5 shrink-0 text-rose-400" />
            )}
            <span>{passwordFeedback.text}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleChangePassword(e)} className="grid gap-3.5 sm:grid-cols-3">
          <div>
            <label
              htmlFor="sec-current-password"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Contraseña actual
            </label>
            <input
              id="sec-current-password"
              type="password"
              autoComplete="current-password"
              required
              disabled={changingPassword}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="••••••••••"
              className="w-full rounded-xl border border-white/10 bg-[#121C36] px-3 py-2 text-xs text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF] disabled:opacity-50"
            />
          </div>

          <div>
            <label
              htmlFor="sec-new-password"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Nueva contraseña
            </label>
            <input
              id="sec-new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={128}
              disabled={changingPassword}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Mínimo 10 caracteres"
              className="w-full rounded-xl border border-white/10 bg-[#121C36] px-3 py-2 text-xs text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF] disabled:opacity-50"
            />
          </div>

          <div>
            <label
              htmlFor="sec-confirm-password"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Confirmar nueva contraseña
            </label>
            <input
              id="sec-confirm-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={128}
              disabled={changingPassword}
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="Repite la nueva contraseña"
              className="w-full rounded-xl border border-white/10 bg-[#121C36] px-3 py-2 text-xs text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF] disabled:opacity-50"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1 sm:col-span-3">
            <p className="text-[11px] text-[#9CA3AF]">
              Al cambiarla, se rota tu sesión actual y se invalidan las demás sesiones abiertas.
            </p>
            <button
              type="submit"
              disabled={changingPassword}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-[#0066FF] px-4 py-2 text-xs font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:opacity-50"
            >
              {changingPassword && <Loader2 size={13} className="animate-spin" />}
              <span>Actualizar contraseña</span>
            </button>
          </div>
        </form>
      </div>

      {/* 2. Active Sessions */}
      <div className="rounded-xl border border-white/[0.08] bg-[#050811] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <MonitorSmartphone size={16} className="mt-0.5 shrink-0 text-[#2B82FF]" />
            <div>
              <h3 className="text-sm font-semibold text-white">Sesiones activas</h3>
              <p className="mt-0.5 text-xs text-[#9CA3AF]">
                Revoca el acceso en otros navegadores o teléfonos de forma inmediata.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={revokingMode !== null}
              onClick={() => void handleRevokeSessions(true)}
              className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#121C36] px-3.5 py-2 text-xs font-semibold text-zinc-100 transition hover:border-[#0066FF]/60 hover:text-white disabled:opacity-50"
            >
              {revokingMode === 'others' ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <LogOut size={13} />
              )}
              <span>Cerrar sesión en otros dispositivos</span>
            </button>

            <button
              type="button"
              disabled={revokingMode !== null}
              onClick={() => void handleRevokeSessions(false)}
              className="flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              {revokingMode === 'all' ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <ShieldAlert size={13} />
              )}
              <span>Cerrar sesión en todos</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3. Security Activity Log */}
      <div className="rounded-xl border border-white/[0.08] bg-[#050811] p-5">
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Actividad de seguridad</h3>
            <p className="text-xs text-[#9CA3AF]">
              Últimos eventos registrados en tu servidor privado.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingEvents}
            onClick={() => void fetchSecurityLog()}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121C36] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#0066FF]/60 hover:text-white disabled:opacity-50"
          >
            <RefreshCw size={12} className={loadingEvents ? 'animate-spin' : ''} />
            <span>Actualizar</span>
          </button>
        </div>

        {eventsError ? (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertCircle size={14} className="shrink-0 text-rose-400" />
            <span>{eventsError}</span>
          </div>
        ) : loadingEvents && events.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 size={15} className="animate-spin text-[#0066FF]" />
            <span>Cargando eventos de seguridad...</span>
          </div>
        ) : events.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#9CA3AF]">
            Todavía no hay eventos de seguridad registrados.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.06]">
            <table className="w-full min-w-[520px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#0D1426] text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                  <th className="px-3.5 py-2.5">Evento</th>
                  <th className="px-3.5 py-2.5">IP</th>
                  <th className="px-3.5 py-2.5">Dispositivo / Navegador</th>
                  <th className="px-3.5 py-2.5 text-right">Cuándo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {events.map((event) => {
                  const badge = getEventBadge(event.eventType);
                  return (
                    <tr key={event.id} className="hover:bg-white/[0.02]">
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-[11px] text-zinc-300 whitespace-nowrap">
                        {event.ip || '—'}
                      </td>
                      <td
                        className="max-w-[240px] truncate px-3.5 py-2.5 text-[11px] text-zinc-400"
                        title={event.userAgent || ''}
                      >
                        {summarizeUserAgent(event.userAgent)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right text-[11px] text-zinc-400 whitespace-nowrap">
                        {formatRelativeTime(event.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
