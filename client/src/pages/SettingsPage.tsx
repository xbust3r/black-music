import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FolderOpen,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import { AccountSecuritySection } from '../components/Settings/AccountSecuritySection';
import { AudioCacheSection } from '../components/Settings/AudioCacheSection';
import { FolderPickerModal } from '../components/Setup/FolderPickerModal';
import { useLibrary } from '../context/LibraryContext';
import { clearAudioCache } from '../utils/audioCache';
import { formatRelativeTime } from '../utils/format';

const OAUTH_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  access_denied:
    'Cancelaste o rechazaste el permiso de acceso a Google Drive. Puedes volver a intentarlo cuando quieras.',
  exchange_failed:
    'No se pudo completar el intercambio de autorización con Google. Verifica tu Client ID, Client Secret y Redirect URI.',
};

const DEFAULT_OAUTH_ERROR_MESSAGE =
  'No se pudo completar la autorización con Google Drive. Verifica tu configuración e inténtalo de nuevo.';

export const SettingsPage: React.FC = () => {
  const {
    authStatus,
    syncStatus,
    loading,
    demoMode,
    setDemoMode,
    refreshAuth,
    refreshAll,
    startSync,
    cancelSync,
    cancellingSync,
    showToast,
  } = useLibrary();

  const [clientIdInput, setClientIdInput] = useState('');
  const [clientSecretInput, setClientSecretInput] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [authBanner, setAuthBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Sync non-secret clientId only when authStatus.clientId changes so the user can edit/clear freely
  useEffect(() => {
    setClientIdInput(authStatus.clientId ?? '');
  }, [authStatus.clientId]);

  // Handle OAuth callback query params (?auth=success / ?auth=error) & immediately clean URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authParam = params.get('auth');
    if (!authParam) return;

    const rawReason = params.get('reason');
    window.history.replaceState({}, '', '/settings');

    if (authParam === 'success') {
      setAuthBanner({
        type: 'success',
        text: 'Google Drive conectado correctamente. Ahora selecciona tu carpeta de música en el Paso 4.',
      });
      if (demoMode) {
        setDemoMode(false);
      }
      showToast('Cuenta de Google Drive conectada.', 'success');
      void refreshAll();
    } else if (authParam === 'error') {
      const safeErrorMessage =
        rawReason && Object.prototype.hasOwnProperty.call(OAUTH_ERROR_MESSAGES, rawReason)
          ? OAUTH_ERROR_MESSAGES[rawReason]
          : DEFAULT_OAUTH_ERROR_MESSAGE;
      setAuthBanner({
        type: 'error',
        text: safeErrorMessage,
      });
      showToast('Error durante la autenticación con Google.', 'error');
      void refreshAuth();
    }
  }, [demoMode, setDemoMode, refreshAll, refreshAuth, showToast]);

  const handleCopyRedirectUri = async () => {
    if (!authStatus.redirectUri) return;
    try {
      await navigator.clipboard.writeText(authStatus.redirectUri);
      setCopiedUri(true);
      showToast('Redirect URI copiada al portapapeles.', 'success');
      window.setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      showToast('No se pudo copiar automáticamente. Cópiala manualmente.', 'error');
    }
  };

  const canKeepExistingSecret = authStatus.configSource === 'db' && authStatus.hasClientSecret;

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedId = clientIdInput.trim();
    const trimmedSecret = clientSecretInput.trim();
    if (!trimmedId) {
      showToast('Introduce tu Google OAuth Client ID.', 'error');
      return;
    }
    if (!trimmedSecret && !canKeepExistingSecret) {
      showToast('Introduce tanto el Client ID como el Client Secret.', 'error');
      return;
    }

    setSavingConfig(true);
    try {
      await api.saveAuthConfig({
        clientId: trimmedId,
        clientSecret: trimmedSecret || undefined,
      });
      // Immediately clear secret from React state (never stored in browser storage)
      setClientSecretInput('');
      await refreshAuth();
      showToast('Credenciales guardadas y cifradas en tu base de datos privada.', 'success');
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : 'No se pudieron guardar las credenciales.',
        'error'
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const handleConnectGoogle = async () => {
    setConnecting(true);
    try {
      const { url } = await api.getAuthUrl();
      if (!url || !url.startsWith('https://accounts.google.com/o/oauth2/')) {
        throw new Error('URL de autorización de Google inválida o no permitida.');
      }
      window.location.assign(url);
    } catch (err) {
      setConnecting(false);
      showToast(
        err instanceof Error ? err.message : 'No se pudo generar la URL de acceso a Google.',
        'error'
      );
    }
  };

  const handleDisconnect = async (clearCredentials = false) => {
    setDisconnecting(true);
    try {
      await api.logout(clearCredentials);
      void clearAudioCache();
      setClientSecretInput('');
      if (clearCredentials) {
        setClientIdInput('');
      }
      await refreshAll();
      showToast(
        clearCredentials
          ? 'Sesión cerrada y credenciales locales eliminadas.'
          : 'Sesión de Google Drive desconectada.',
        'info'
      );
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : 'No se pudo cerrar la sesión.',
        'error'
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const isSyncing = syncStatus.status === 'syncing';
  const step1Done = authStatus.configured;
  const step2Done = authStatus.configured && authStatus.hasClientSecret;
  const step3Done = authStatus.authenticated;
  const step4Done = Boolean(authStatus.selectedFolder);

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#00FF66]/30 bg-[#00FF66]/10 px-3 py-1 text-[11px] font-semibold text-[#00FF66]">
            <ShieldCheck size={13} />
            <span>saenz.pe · Privado · Cifrado AES-256-GCM · Solo Lectura</span>
          </div>
          <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-white">
            Configuración de Google Drive
          </h1>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Conecta tu propia cuenta de Google Drive en 4 pasos. Los tokens se cifran con
            AES-256-GCM en tu propio servidor privado, sin terceros ni telemetría.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setDemoMode(!demoMode)}
          className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
            demoMode
              ? 'border-[#00FF66]/50 bg-[#00FF66]/15 text-[#00FF66]'
              : 'border-white/10 bg-[#0D1426] text-zinc-200 hover:border-[#0066FF]/50 hover:text-white'
          }`}
        >
          <Sparkles size={14} />
          <span>{demoMode ? 'Desactivar Modo Demo' : 'Probar en Modo Demo'}</span>
        </button>
      </div>

      {/* Callback Banner */}
      {authBanner && (
        <div
          className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${
            authBanner.type === 'success'
              ? 'border-[#00FF66]/40 bg-[#00FF66]/10 text-emerald-100'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-100'
          }`}
        >
          {authBanner.type === 'success' ? (
            <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#00FF66]" />
          ) : (
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-rose-400" />
          )}
          <p className="flex-1">{authBanner.text}</p>
        </div>
      )}

      {/* Step 1: Google Cloud OAuth Instructions */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/85 p-6 backdrop-blur-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                step1Done
                  ? 'bg-[#00FF66]/20 text-[#00FF66]'
                  : 'bg-[#0066FF]/20 text-[#93C5FD]'
              }`}
            >
              1
            </span>
            <div>
              <h2 className="text-base font-semibold text-white">
                Crea tu cliente OAuth 2.0 en Google Cloud Console
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                Solo se solicitará permiso de lectura (`drive.readonly`).
              </p>
            </div>
          </div>
          {step1Done && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#00FF66]/15 px-2.5 py-1 text-[11px] font-semibold text-[#00FF66]">
              <Check size={12} /> Configurado
            </span>
          )}
        </div>

        <ol className="mt-4 space-y-2 pl-11 text-xs leading-relaxed text-zinc-300 list-decimal">
          <li>
            Abre Google Cloud Console, crea o elige un proyecto privado y habilita la{' '}
            <span className="font-semibold text-white">Google Drive API</span>.
          </li>
          <li>
            En <span className="font-semibold text-white">Pantalla de consentimiento OAuth</span>,
            configúrala en modo <span className="font-semibold text-white">Externo (Pruebas)</span>{' '}
            y añade tu propio correo en <span className="font-semibold text-white">Usuarios de prueba</span>.
          </li>
          <li>
            En <span className="font-semibold text-white">Credenciales → Crear credenciales → ID de cliente OAuth</span>,
            elige <span className="font-semibold text-white">Aplicación web</span> y añade esta{' '}
            <span className="font-semibold text-white">URI de redireccionamiento autorizada</span> exacta:
          </li>
        </ol>

        {!loading && !authStatus.redirectUri && (
          <div
            role="alert"
            className="mt-4 ml-11 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100"
          >
            <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold text-amber-200">
                Configura APP_URL antes de conectar Google Drive
              </p>
              <p className="mt-0.5 text-amber-100/90">
                No se ha definido una URI de redireccionamiento en el servidor. Añade{' '}
                <code className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[11px] text-amber-200">
                  APP_URL=https://tu-dominio.com
                </code>{' '}
                en{' '}
                <code className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[11px] text-amber-200">
                  storage/.env
                </code>{' '}
                y recarga esta página.
              </p>
            </div>
          </div>
        )}

        <div className="mt-4 ml-11 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#050811] px-3.5 py-2.5">
          <code
            className={`flex-1 break-all font-mono text-xs ${
              authStatus.redirectUri ? 'text-[#00FF66]' : 'text-[#9CA3AF]'
            }`}
          >
            {authStatus.redirectUri ||
              (loading
                ? 'Cargando URI de redireccionamiento...'
                : 'APP_URL no configurado en storage/.env')}
          </code>
          <button
            type="button"
            disabled={!authStatus.redirectUri}
            onClick={() => void handleCopyRedirectUri()}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121C36] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#0066FF]/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copiedUri ? <Check size={13} className="text-[#00FF66]" /> : <Copy size={13} />}
            <span>{copiedUri ? 'Copiada' : 'Copiar URI'}</span>
          </button>
        </div>
      </section>

      {/* Step 2: Save Client ID & Client Secret */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/85 p-6 backdrop-blur-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                step2Done ? 'bg-[#00FF66]/20 text-[#00FF66]' : 'bg-[#0066FF]/20 text-[#93C5FD]'
              }`}
            >
              2
            </span>
            <div>
              <h2 className="text-base font-semibold text-white">
                Guarda tus credenciales privadas
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                El Client Secret se cifra en SQLite con AES-256-GCM y nunca se guarda en el navegador.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${
              authStatus.configSource === 'env'
                ? 'border-[#0066FF]/40 bg-[#0066FF]/15 text-[#93C5FD]'
                : authStatus.configSource === 'db'
                  ? 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]'
                  : 'border-white/10 bg-white/5 text-[#9CA3AF]'
            }`}
          >
            <KeyRound size={12} />
            <span>
              {authStatus.configSource === 'env'
                ? 'Cargado desde .env'
                : authStatus.configSource === 'db'
                  ? 'Cifrado en SQLite'
                  : 'Sin configurar'}
            </span>
          </span>
        </div>

        <form onSubmit={handleSaveCredentials} className="mt-5 space-y-4 pl-11">
          <div>
            <label htmlFor="oauth-client-id" className="mb-1.5 block text-xs font-medium text-zinc-300">
              Google OAuth Client ID
            </label>
            <input
              id="oauth-client-id"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={clientIdInput}
              onChange={(e) => setClientIdInput(e.target.value)}
              placeholder="1234567890-abcdefg.apps.googleusercontent.com"
              className="w-full rounded-xl border border-white/10 bg-[#121C36] px-3.5 py-2.5 font-mono text-xs text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF]"
            />
          </div>

          <div>
            <label
              htmlFor="oauth-client-secret"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Google OAuth Client Secret
            </label>
            <input
              id="oauth-client-secret"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={clientSecretInput}
              onChange={(e) => setClientSecretInput(e.target.value)}
              placeholder={
                authStatus.hasClientSecret
                  ? '•••••••••••••••••••••• (guardado — escribe solo para reemplazar)'
                  : 'GOCSPX-...'
              }
              className="w-full rounded-xl border border-white/10 bg-[#121C36] px-3.5 py-2.5 font-mono text-xs text-white placeholder-[#9CA3AF]/70 outline-none transition focus:border-[#0066FF]"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#9CA3AF]">
              Al guardar, el campo secreto se limpia de memoria automáticamente.
            </p>
            <button
              type="submit"
              disabled={savingConfig}
              className="flex items-center gap-2 rounded-xl bg-[#0066FF] px-4 py-2 text-xs font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:opacity-50"
            >
              {savingConfig && <Loader2 size={13} className="animate-spin" />}
              <span>Guardar credenciales</span>
            </button>
          </div>
        </form>
      </section>

      {/* Step 3: Authorize Google Drive */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/85 p-6 backdrop-blur-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                step3Done ? 'bg-[#00FF66]/20 text-[#00FF66]' : 'bg-[#0066FF]/20 text-[#93C5FD]'
              }`}
            >
              3
            </span>
            <div>
              <h2 className="text-base font-semibold text-white">
                Autoriza el acceso privado a Google Drive
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                Usa OAuth2 con PKCE (S256) y `state` de un solo uso validado en el backend.
              </p>
            </div>
          </div>

          {step3Done && authStatus.user && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#00FF66]/15 px-3 py-1 text-xs font-semibold text-[#00FF66]">
              <CheckCircle2 size={13} />
              <span>{authStatus.user.email}</span>
            </span>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 pl-11">
          {!authStatus.authenticated ? (
            <button
              type="button"
              disabled={!authStatus.configured || !authStatus.redirectUri || connecting}
              onClick={() => void handleConnectGoogle()}
              className="flex items-center gap-2 rounded-xl bg-[#0066FF] px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {connecting ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}
              <span>Conectar con Google Drive</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={connecting}
                onClick={() => void handleConnectGoogle()}
                className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#121C36] px-4 py-2 text-xs font-semibold text-white transition hover:border-[#0066FF]/60"
              >
                <Link2 size={14} />
                <span>Reconectar cuenta</span>
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleDisconnect(false)}
                className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              >
                {disconnecting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <LogOut size={14} />
                )}
                <span>Desconectar Drive</span>
              </button>
              {authStatus.configSource === 'db' && (
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => void handleDisconnect(true)}
                  className="rounded-xl px-3 py-2 text-xs text-[#9CA3AF] transition hover:bg-white/5 hover:text-rose-300"
                >
                  Desconectar y borrar credenciales
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {/* Step 4: Select Folder & Sync Library */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1426]/85 p-6 backdrop-blur-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                step4Done ? 'bg-[#00FF66]/20 text-[#00FF66]' : 'bg-[#0066FF]/20 text-[#93C5FD]'
              }`}
            >
              4
            </span>
            <div>
              <h2 className="text-base font-semibold text-white">
                Selecciona tu carpeta de música y sincroniza
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                Los archivos de audio permanecen en Google Drive y se transmiten bajo demanda.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5 space-y-4 pl-11">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#121C36]/80 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0066FF]/20 text-[#2B82FF]">
                <HardDrive size={18} />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
                  Carpeta vinculada
                </p>
                <p className="truncate text-sm font-semibold text-white">
                  {authStatus.selectedFolder
                    ? authStatus.selectedFolder.name
                    : 'Ninguna carpeta seleccionada todavía'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!authStatus.authenticated}
                onClick={() => setFolderPickerOpen(true)}
                className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#0D1426] px-4 py-2 text-xs font-semibold text-white transition hover:border-[#0066FF]/60 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FolderOpen size={14} className="text-[#2B82FF]" />
                <span>{authStatus.selectedFolder ? 'Cambiar carpeta' : 'Elegir carpeta'}</span>
              </button>

              {isSyncing ? (
                <button
                  type="button"
                  disabled={cancellingSync}
                  onClick={() => void cancelSync()}
                  className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {cancellingSync ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Square size={12} className="fill-current" />
                  )}
                  <span>{cancellingSync ? 'Deteniendo...' : 'Detener sincronización'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!authStatus.authenticated || !authStatus.selectedFolder}
                  onClick={() => void startSync()}
                  className="flex items-center gap-2 rounded-xl bg-[#0066FF] px-4 py-2 text-xs font-semibold text-white shadow-glow transition hover:bg-[#2B82FF] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RefreshCw size={14} />
                  <span>
                    {syncStatus.status === 'cancelled'
                      ? 'Volver a sincronizar'
                      : 'Sincronizar Biblioteca'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Live Sync Progress & Counters */}
          <div className="rounded-xl border border-white/[0.08] bg-[#050811] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                {isSyncing ? (
                  <>
                    <Loader2 size={14} className="animate-spin text-[#0066FF]" />
                    <span>Escaneando subcarpetas en Google Drive...</span>
                  </>
                ) : syncStatus.status === 'cancelled' ? (
                  <>
                    <AlertCircle size={14} className="text-amber-400" />
                    <span className="text-amber-300">
                      Sincronización detenida — se conservaron las pistas ya indexadas.
                    </span>
                  </>
                ) : syncStatus.status === 'error' ? (
                  <>
                    <AlertCircle size={14} className="text-rose-400" />
                    <span className="text-rose-300">
                      Error de sincronización: {syncStatus.error ?? 'Error desconocido'}
                    </span>
                  </>
                ) : (
                  <span>
                    Última sincronización: {formatRelativeTime(syncStatus.lastSyncAt)}
                  </span>
                )}
              </div>
              <span className="font-mono text-[11px] uppercase tracking-wider text-[#9CA3AF]">
                Estado: {syncStatus.status}
              </span>
            </div>

            {isSyncing && (
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-[#0066FF] to-[#00FF66]" />
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: 'Carpetas', value: syncStatus.foldersScanned },
                { label: 'Archivos', value: syncStatus.filesFound },
                { label: 'Nuevas', value: syncStatus.tracksAdded },
                { label: 'Actualizadas', value: syncStatus.tracksUpdated },
                { label: 'Eliminadas', value: syncStatus.tracksRemoved },
              ].map((metric) => (
                <div
                  key={metric.label}
                  className="rounded-lg border border-white/[0.06] bg-[#0D1426] px-3 py-2"
                >
                  <p className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                    {metric.label}
                  </p>
                  <p className="mt-0.5 font-mono text-base font-bold text-white">{metric.value}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <AudioCacheSection />

      <AccountSecuritySection />

      <FolderPickerModal
        open={folderPickerOpen}
        currentFolder={authStatus.selectedFolder}
        onClose={() => setFolderPickerOpen(false)}
        onSelected={async (folder) => {
          await refreshAuth();
          showToast(`Carpeta "${folder.name}" vinculada. Ya puedes sincronizar.`, 'success');
        }}
      />
    </div>
  );
};
