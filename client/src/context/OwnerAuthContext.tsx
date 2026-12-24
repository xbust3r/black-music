import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  ApiError,
  clearCsrfToken,
  setCsrfToken,
  setOnOwnerAuthRequired,
} from '../api/client';
import type { OwnerStatus } from '../types/api';
import { clearAudioCache, loadOfflineLibrarySnapshot } from '../utils/audioCache';

const PLAYBACK_STATE_STORAGE_KEY = 'bm_ui_playback_state';

function clearSavedPlaybackState(): void {
  try {
    window.localStorage.removeItem(PLAYBACK_STATE_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

interface OwnerAuthContextValue {
  loading: boolean;
  ownerAuthEnabled: boolean;
  setupRequired: boolean;
  authenticated: boolean;
  offlineMode: boolean;
  username: string | null;
  serverError: string | null;
  refreshOwnerStatus: () => Promise<void>;
  applyOwnerStatus: (status: OwnerStatus) => void;
  setup: (username: string, password: string, rememberMe?: boolean) => Promise<OwnerStatus>;
  login: (username: string, password: string, rememberMe?: boolean) => Promise<OwnerStatus>;
  logout: () => Promise<void>;
}

const OwnerAuthContext = createContext<OwnerAuthContextValue | null>(null);

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackHostname(): boolean {
  return typeof window !== 'undefined' && LOOPBACK_HOSTNAMES.has(window.location.hostname);
}

export const OwnerAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [ownerAuthEnabled, setOwnerAuthEnabled] = useState<boolean>(true);
  const [setupRequired, setSetupRequired] = useState<boolean>(false);
  const [authenticated, setAuthenticated] = useState<boolean>(false);
  const [offlineMode, setOfflineMode] = useState<boolean>(false);
  const [username, setUsername] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  const authenticatedRef = useRef<boolean>(authenticated);
  const offlineModeRef = useRef<boolean>(offlineMode);
  authenticatedRef.current = authenticated;
  offlineModeRef.current = offlineMode;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyOwnerStatus = useCallback((status: OwnerStatus) => {
    setOwnerAuthEnabled(true);
    setSetupRequired(Boolean(status.setupRequired));
    const isAuthed = Boolean(status.authenticated);
    setOfflineMode(false);
    setAuthenticated(isAuthed);
    setUsername(isAuthed ? status.username : null);
    setCsrfToken(isAuthed ? status.csrfToken : null);
    if (!isAuthed) {
      clearSavedPlaybackState();
      void clearAudioCache();
    }
    setServerError(null);
  }, []);

  const refreshOwnerStatus = useCallback(async () => {
    // Avoid flashing full loading splash when silently reconnecting from offlineMode
    if (!offlineModeRef.current) {
      setLoading(true);
    }
    setServerError(null);
    try {
      const status = await api.getOwnerStatus();
      if (!mountedRef.current) return;
      applyOwnerStatus(status);
    } catch (err) {
      if (!mountedRef.current) return;
      if (
        err instanceof ApiError &&
        err.status === 404 &&
        err.code === 'NOT_FOUND' &&
        isLoopbackHostname()
      ) {
        // Local Node dev backend (JSON API 404 NOT_FOUND on loopback only): bypass owner gate seamlessly
        clearCsrfToken();
        setOwnerAuthEnabled(false);
        setSetupRequired(false);
        setOfflineMode(false);
        setAuthenticated(true);
        setUsername(null);
        setServerError(null);
        return;
      }

      // Strictly network error only (NEVER an HTTP ApiError like 401/403/500): check offline PWA snapshot
      const isNetworkOfflineError = !(err instanceof ApiError);

      if (isNetworkOfflineError) {
        const snapshot = await loadOfflineLibrarySnapshot();
        if (!mountedRef.current) return;
        if (snapshot) {
          clearCsrfToken();
          setOwnerAuthEnabled(true);
          setSetupRequired(false);
          setOfflineMode(true);
          setAuthenticated(true);
          setUsername(snapshot.username);
          setServerError(null);
          return;
        }
      }

      // Fail closed on any non-loopback 404, HTTP error, or network error without offline snapshot
      clearCsrfToken();
      setOwnerAuthEnabled(true);
      setOfflineMode(false);
      setAuthenticated(false);
      setUsername(null);
      setServerError(
        err instanceof ApiError && err.status === 404
          ? 'No se encontró el endpoint de autenticación privada (/api/owner/status). Verifica la configuración de mod_rewrite y del servidor PHP.'
          : err instanceof ApiError
            ? err.message
            : 'No se puede conectar con el servidor de Black Music. Verifica tu conexión e inténtalo de nuevo.'
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [applyOwnerStatus]);

  // Register centralized 401 OWNER_AUTH_REQUIRED handler
  useEffect(() => {
    setOnOwnerAuthRequired(() => {
      clearCsrfToken();
      clearSavedPlaybackState();
      void clearAudioCache();
      if (!mountedRef.current) return;
      setOwnerAuthEnabled(true);
      setOfflineMode(false);
      setAuthenticated(false);
      setUsername(null);
    });
    return () => {
      setOnOwnerAuthRequired(null);
    };
  }, []);

  // Automatically recover online session when connectivity returns, or enter offline mode cleanly when dropping offline
  useEffect(() => {
    const handleOnline = () => {
      if (offlineModeRef.current) {
        void refreshOwnerStatus();
      }
    };

    const handleOffline = () => {
      if (authenticatedRef.current) {
        setOfflineMode(true);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshOwnerStatus]);

  useEffect(() => {
    void refreshOwnerStatus();
  }, [refreshOwnerStatus]);

  const setup = useCallback(
    async (nextUsername: string, password: string, rememberMe = true): Promise<OwnerStatus> => {
      const status = await api.ownerSetup({ username: nextUsername, password, rememberMe });
      if (mountedRef.current) {
        applyOwnerStatus(status);
      }
      return status;
    },
    [applyOwnerStatus]
  );

  const login = useCallback(
    async (nextUsername: string, password: string, rememberMe = true): Promise<OwnerStatus> => {
      const status = await api.ownerLogin({ username: nextUsername, password, rememberMe });
      if (mountedRef.current) {
        applyOwnerStatus(status);
      }
      return status;
    },
    [applyOwnerStatus]
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      // Send POST /api/owner/logout while CSRF token is still loaded in memory
      if (!offlineModeRef.current) {
        await api.ownerLogout();
      }
    } catch {
      // Always lock UI locally even if session already expired or offline
    } finally {
      clearCsrfToken();
      clearSavedPlaybackState();
      void clearAudioCache();
      if (mountedRef.current) {
        setOfflineMode(false);
        setAuthenticated(false);
        setUsername(null);
      }
    }
  }, []);

  const value = useMemo<OwnerAuthContextValue>(
    () => ({
      loading,
      ownerAuthEnabled,
      setupRequired,
      authenticated,
      offlineMode,
      username,
      serverError,
      refreshOwnerStatus,
      applyOwnerStatus,
      setup,
      login,
      logout,
    }),
    [
      loading,
      ownerAuthEnabled,
      setupRequired,
      authenticated,
      offlineMode,
      username,
      serverError,
      refreshOwnerStatus,
      applyOwnerStatus,
      setup,
      login,
      logout,
    ]
  );

  return <OwnerAuthContext.Provider value={value}>{children}</OwnerAuthContext.Provider>;
};

export function useOwnerAuth(): OwnerAuthContextValue {
  const ctx = useContext(OwnerAuthContext);
  if (!ctx) {
    throw new Error('useOwnerAuth must be used within OwnerAuthProvider');
  }
  return ctx;
}
