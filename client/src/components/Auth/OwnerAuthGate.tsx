import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Clock,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { ApiError } from '../../api/client';
import { useOwnerAuth } from '../../context/OwnerAuthContext';
import { SaenzLogo } from '../Brand/SaenzLogo';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,40}$/;

function formatLockoutCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes > 0) {
    return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
  }
  return `${seconds} s`;
}

export const OwnerAuthGate: React.FC = () => {
  const { setupRequired, serverError, setup, login, refreshOwnerStatus } = useOwnerAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);

  // Live 1-second UI countdown when rate limited (429 TOO_MANY_REQUESTS). Never auto-retries.
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  // Reset transient form error when switching between setup and login modes
  useEffect(() => {
    setPassword('');
    setConfirmPassword('');
    setLockoutSeconds(0);
  }, [setupRequired]);

  const handleRetryConnection = async () => {
    setRetryingConnection(true);
    setErrorMessage(null);
    try {
      await refreshOwnerStatus();
    } finally {
      setRetryingConnection(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting || lockoutSeconds > 0) return;

    const trimmedUsername = username.trim();
    const submittedPassword = password;
    const submittedConfirm = confirmPassword;

    // Security baseline: ALWAYS clear password React state immediately on submit (both success & error)
    setPassword('');
    setConfirmPassword('');
    setErrorMessage(null);

    if (setupRequired) {
      if (!USERNAME_PATTERN.test(trimmedUsername)) {
        setErrorMessage(
          'El nombre de usuario debe tener entre 3 y 40 caracteres (letras, números, punto, guion o guion bajo).'
        );
        return;
      }
      const byteLength = new TextEncoder().encode(submittedPassword).length;
      if (submittedPassword.length < 10) {
        setErrorMessage('La contraseña debe tener al menos 10 caracteres.');
        return;
      }
      if (byteLength > 128) {
        setErrorMessage('La contraseña no puede superar los 128 bytes.');
        return;
      }
      if (submittedPassword !== submittedConfirm) {
        setErrorMessage('Las contraseñas no coinciden. Vuelve a escribirlas.');
        return;
      }
    } else {
      if (!trimmedUsername || !submittedPassword) {
        setErrorMessage('Introduce tu usuario y contraseña para continuar.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (setupRequired) {
        await setup(trimmedUsername, submittedPassword, rememberMe);
      } else {
        await login(trimmedUsername, submittedPassword, rememberMe);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 || err.code === 'TOO_MANY_REQUESTS') {
          const waitSeconds = err.retryAfterSeconds ?? 0;
          if (waitSeconds > 0) {
            setLockoutSeconds(waitSeconds);
            setErrorMessage(
              'Demasiados intentos fallidos. Espera a que finalice el tiempo de bloqueo antes de volver a intentarlo.'
            );
          } else {
            setErrorMessage(
              'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.'
            );
          }
        } else if (err.code === 'INVALID_CREDENTIALS' || err.status === 401) {
          setErrorMessage('Usuario o contraseña incorrectos.');
        } else if (err.code === 'OWNER_ALREADY_CONFIGURED' || err.status === 409) {
          setErrorMessage(
            'El acceso privado ya está configurado en este servidor. Inicia sesión con tu cuenta.'
          );
          void refreshOwnerStatus();
        } else {
          setErrorMessage(err.message || 'No se pudo completar la autenticación.');
        }
      } else {
        setErrorMessage(
          'No se pudo conectar con el servidor de Black Music. Inténtalo de nuevo en unos instantes.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isLockedOut = lockoutSeconds > 0;

  return (
    <div className="saenz-ambient-bg relative flex h-full w-full items-center justify-center overflow-y-auto px-4 py-10 text-[#F3F4F6]">
      <div className="relative z-10 w-full max-w-md">
        {/* Brand header */}
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#0066FF]/35 bg-[#0D1426]/90 p-3 shadow-[0_0_36px_rgba(0,102,255,0.34)]">
            <SaenzLogo className="h-full w-full" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-white">Black Music</h1>
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#0066FF]/35 bg-[#0066FF]/15 px-3 py-1 text-[11px] font-semibold text-[#93C5FD]">
            <Lock size={11} className="text-[#00FF66]" />
            <span>saenz.pe · Servidor Musical Privado</span>
          </div>
        </div>

        {/* Auth Card */}
        <div className="rounded-3xl border border-white/[0.08] bg-[#0D1426]/85 p-6 shadow-panel backdrop-blur-xl sm:p-8">
          <div className="mb-6">
            <h2 className="text-xl font-bold tracking-tight text-white">
              {setupRequired ? 'Configura tu acceso privado' : 'Iniciar sesión privada'}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
              {setupRequired
                ? 'Crea la cuenta única de propietario para proteger tu biblioteca y tu conexión con Google Drive.'
                : 'Introduce tus credenciales de propietario para desbloquear tu reproductor privado.'}
            </p>
          </div>

          {serverError ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs leading-relaxed text-rose-100"
              >
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-rose-400" />
                <span>{serverError}</span>
              </div>
              <button
                type="button"
                disabled={retryingConnection}
                onClick={() => void handleRetryConnection()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0066FF] px-4 py-3 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:opacity-50"
              >
                {retryingConnection ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <RefreshCw size={16} />
                )}
                <span>Reintentar conexión</span>
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
              {/* Privacy notice on First-Time Setup */}
              {setupRequired && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-[#00FF66]/25 bg-[#00FF66]/[0.08] p-3.5 text-xs leading-relaxed text-emerald-100">
                  <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[#00FF66]" />
                  <span>
                    Solo tú podrás acceder a tu música y Google Drive en este servidor. Esta
                    configuración se realiza una única vez.
                  </span>
                </div>
              )}

              {/* Rate-limit countdown banner */}
              {isLockedOut && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100"
                >
                  <Clock size={16} className="mt-0.5 shrink-0 text-amber-400" />
                  <div>
                    <p className="font-semibold text-amber-200">Acceso temporalmente bloqueado</p>
                    <p className="mt-0.5 text-amber-100/90">
                      Podrás intentarlo de nuevo en{' '}
                      <span className="font-mono font-semibold text-white">
                        {formatLockoutCountdown(lockoutSeconds)}
                      </span>
                      .
                    </p>
                  </div>
                </div>
              )}

              {/* Error banner */}
              {errorMessage && !isLockedOut && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-100"
                >
                  <AlertCircle size={16} className="mt-0.5 shrink-0 text-rose-400" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Username */}
              <div>
                <label
                  htmlFor="owner-username"
                  className="mb-1.5 block text-xs font-medium text-zinc-300"
                >
                  Usuario
                </label>
                <div className="relative">
                  <User
                    size={15}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                  />
                  <input
                    id="owner-username"
                    name="username"
                    type="text"
                    required
                    minLength={setupRequired ? 3 : 1}
                    maxLength={40}
                    autoComplete="username"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoFocus
                    disabled={submitting || isLockedOut}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={setupRequired ? 'ej. propietario' : 'Tu usuario'}
                    className="w-full rounded-xl border border-white/[0.08] bg-[#121C36]/90 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF] focus:ring-1 focus:ring-[#0066FF]/40 disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                {setupRequired && (
                  <p className="mt-1 text-[11px] text-[#9CA3AF]">
                    De 3 a 40 caracteres: letras, números, punto, guion o guion bajo.
                  </p>
                )}
              </div>

              {/* Password */}
              <div>
                <label
                  htmlFor="owner-password"
                  className="mb-1.5 block text-xs font-medium text-zinc-300"
                >
                  Contraseña
                </label>
                <div className="relative">
                  <KeyRound
                    size={15}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                  />
                  <input
                    id="owner-password"
                    name="password"
                    type="password"
                    required
                    minLength={setupRequired ? 10 : 1}
                    maxLength={128}
                    autoComplete={setupRequired ? 'new-password' : 'current-password'}
                    disabled={submitting || isLockedOut}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      setupRequired ? 'Mínimo 10 caracteres' : 'Introduce tu contraseña'
                    }
                    className="w-full rounded-xl border border-white/[0.08] bg-[#121C36]/90 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF] focus:ring-1 focus:ring-[#0066FF]/40 disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                {setupRequired && (
                  <p className="mt-1 text-[11px] text-[#9CA3AF]">
                    Mínimo 10 caracteres. Se almacena cifrada con hash seguro en el servidor.
                  </p>
                )}
              </div>

              {/* Confirm Password (Setup mode only) */}
              {setupRequired && (
                <div>
                  <label
                    htmlFor="owner-password-confirm"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    Confirmar contraseña
                  </label>
                  <div className="relative">
                    <KeyRound
                      size={15}
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                    />
                    <input
                      id="owner-password-confirm"
                      name="confirmPassword"
                      type="password"
                      required
                      minLength={10}
                      maxLength={128}
                      autoComplete="new-password"
                      disabled={submitting || isLockedOut}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repite tu contraseña"
                      className="w-full rounded-xl border border-white/[0.08] bg-[#121C36]/90 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF] focus:ring-1 focus:ring-[#0066FF]/40 disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </div>
                </div>
              )}

              {/* Remember Me (30 days) checkbox */}
              <label
                htmlFor="owner-remember-me"
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.06] bg-[#050811]/70 px-3.5 py-2.5 text-xs text-zinc-300 transition hover:border-[#0066FF]/40"
              >
                <input
                  id="owner-remember-me"
                  name="rememberMe"
                  type="checkbox"
                  checked={rememberMe}
                  disabled={submitting || isLockedOut}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#121C36] accent-[#0066FF] focus:ring-[#0066FF]"
                />
                <span className="leading-snug">
                  <span className="font-medium text-white">
                    Recordar sesión en este dispositivo (30 días)
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#9CA3AF]">
                    Ideal para tu teléfono u ordenador personal y escuchar tus canciones guardadas
                    sin conexión.
                  </span>
                </span>
              </label>

              {/* Submit button */}
              <button
                type="submit"
                disabled={submitting || isLockedOut}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0066FF] px-4 py-3 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>{setupRequired ? 'Creando acceso...' : 'Verificando...'}</span>
                  </>
                ) : isLockedOut ? (
                  <>
                    <Clock size={16} />
                    <span>Bloqueado ({formatLockoutCountdown(lockoutSeconds)})</span>
                  </>
                ) : (
                  <>
                    <Lock size={15} />
                    <span>{setupRequired ? 'Guardar y entrar' : 'Desbloquear Black Music'}</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="mt-5 text-center text-[11px] text-[#9CA3AF]">
          Sesión protegida con cookie HttpOnly y token CSRF en memoria. Sin rastreadores externos.
        </p>
      </div>
    </div>
  );
};
