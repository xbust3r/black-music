import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { OwnerAuthGate } from './components/Auth/OwnerAuthGate';
import { SaenzLogo } from './components/Brand/SaenzLogo';
import { AppShell } from './components/Layout/AppShell';
import { LibraryProvider } from './context/LibraryContext';
import { OwnerAuthProvider, useOwnerAuth } from './context/OwnerAuthContext';
import { PlayerProvider } from './context/PlayerContext';
import { DownloadsPage } from './pages/DownloadsPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { RecentPage } from './pages/RecentPage';
import { SettingsPage } from './pages/SettingsPage';

const AppGate: React.FC = () => {
  const { loading, ownerAuthEnabled, authenticated } = useOwnerAuth();

  if (loading) {
    return (
      <div className="saenz-ambient-bg flex h-full w-full flex-col items-center justify-center px-4 text-[#F3F4F6]">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#0066FF]/30 bg-[#0D1426]/90 p-3 shadow-[0_0_36px_rgba(0,102,255,0.32)]">
          <SaenzLogo className="h-full w-full" />
        </div>
        <p className="mt-4 text-lg font-bold tracking-tight text-white">Black Music</p>
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-[#9CA3AF]">saenz.pe</p>
        <div className="mt-5 flex items-center gap-2.5 text-sm font-medium text-[#9CA3AF]">
          <Loader2 size={16} className="animate-spin text-[#0066FF]" />
          <span>Verificando acceso privado...</span>
        </div>
      </div>
    );
  }

  if (ownerAuthEnabled && !authenticated) {
    return <OwnerAuthGate />;
  }

  return (
    <LibraryProvider>
      <PlayerProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/favorites" element={<FavoritesPage />} />
            <Route path="/downloads" element={<DownloadsPage />} />
            <Route path="/recent" element={<RecentPage />} />
            <Route path="/playlists/:id" element={<PlaylistPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </PlayerProvider>
    </LibraryProvider>
  );
};

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <OwnerAuthProvider>
        <AppGate />
      </OwnerAuthProvider>
    </BrowserRouter>
  );
};

export default App;
