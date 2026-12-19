import './app.css';

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router';

import { loadInterfaceLanguage } from '@/bridge/remote-control';
import { LibraryPage } from '@/features/library/library-page';
import { MenuLayout } from '@/features/menu/menu';
import { MenuFocusProvider } from '@/features/menu/providers/menu-focus-context';
import { RemoteQueuePage } from '@/features/remote/remote-queue';
import { ScreenBeacon } from '@/features/screen/screen-beacon';
import { ScreenQr } from '@/features/screen/screen-qr';
import { syncLanguagePreference, useTranslation } from '@/i18n';
import { Toaster } from '@/shared/components/ui/sonner';
import { TooltipProvider } from '@/shared/components/ui/tooltip';
import { useConfig } from '@/shared/config/use-config';
import { REMOTE_LANGUAGE } from '@/shared/query-keys';

import { NavInputProvider } from './providers/nav-input-context';
import { ThemeProvider } from './providers/theme-context';

const Playback = lazy(() =>
  import('@/features/playback/playback').then((module) => ({ default: module.Playback })),
);
const ScreenPage = lazy(() =>
  import('@/features/screen/screen-page').then((module) => ({ default: module.ScreenPage })),
);
const QuizHost = lazy(() =>
  import('@/features/quiz/quiz-host').then((module) => ({ default: module.QuizHost })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/settings').then((module) => ({ default: module.SettingsPage })),
);

const queryClient = new QueryClient();

/**
 * The phone page skips the host shell: it has no host config and no business loading library or playback state.
 */
const isRemoteQueue = (): boolean => window.location.pathname.replace(/\/+$/, '') === '/q';

const InnerWrapper = () => (
  <>
    <MenuFocusProvider>
      <ScreenBeacon />
      <BrowserRouter>
        <ScreenQr />
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<MenuLayout />}>
              <Route index element={<LibraryPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
            <Route path="/playback" element={<Playback />} />
            <Route path="/screen" element={<ScreenPage />} />
            <Route path="/quiz" element={<QuizHost />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </MenuFocusProvider>
    <Toaster />
  </>
);

/**
 * The phone is served by the LAN router, so it never receives the host's
 * bootstrap payload. Ask for the interface language so the remote reads the
 * same language the host selected.
 */
const RemoteLanguageSync = () => {
  const { data } = useQuery({
    queryKey: REMOTE_LANGUAGE,
    queryFn: loadInterfaceLanguage,
    retry: false,
  });

  useEffect(() => {
    if (data !== undefined) {
      syncLanguagePreference(data);
    }
  }, [data]);

  return null;
};

const RemoteShell = () => (
  <ThemeProvider defaultTheme="dark">
    <RemoteLanguageSync />
    <TooltipProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/q" element={<RemoteQueuePage />} />
        </Routes>
      </BrowserRouter>
      <Toaster />
    </TooltipProvider>
  </ThemeProvider>
);

const ThemeWrapper = () => {
  const { data: config } = useConfig();

  useEffect(() => {
    if (config !== undefined) {
      syncLanguagePreference(config.language);
    }
  }, [config]);

  return (
    <ThemeProvider defaultTheme={config?.dark_mode === false ? 'light' : 'dark'}>
      <TooltipProvider>
        <InnerWrapper />
      </TooltipProvider>
    </ThemeProvider>
  );
};

export const App = () => {
  useTranslation();

  return (
    <NavInputProvider>
      <QueryClientProvider client={queryClient}>
        {isRemoteQueue() ? <RemoteShell /> : <ThemeWrapper />}
      </QueryClientProvider>
    </NavInputProvider>
  );
};
