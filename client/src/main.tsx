import React from 'react';
import ReactDOM from 'react-dom/client';

import { App } from '@/app/app';
import { ThemeProvider } from '@/app/providers/theme-context';
import { loadAuthStatus, redeemPairing } from '@/bridge/auth';
import { getMediaEndpoint } from '@/bridge/playback.tauri';
import { isTauri } from '@/bridge/runtime';
import { webBootstrapSchema } from '@/bridge/schemas';
import { AuthGate } from '@/features/auth/auth-gate';

document.addEventListener('contextmenu', (e) => e.preventDefault());

/**
 * Tauri injects `window.__NIGHTINGALE_*` ahead of script execution via the
 * main webview's `initialization_script`; dynamically created webviews fetch
 * the media endpoint before React mounts. The web target gets its payload from
 * `/api/bootstrap` and also seeds the globals before mounting.
 */
async function loadBootstrap(): Promise<void> {
  if (isTauri) {
    if (!window.__NIGHTINGALE_MEDIA_ENDPOINT__) {
      try {
        window.__NIGHTINGALE_MEDIA_ENDPOINT__ = await getMediaEndpoint();
      } catch {}
    }
    return;
  }

  try {
    const res = await fetch('/api/bootstrap');
    if (!res.ok) {
      return;
    }
    const data: unknown = await res.json();
    const bootstrap = webBootstrapSchema.parse(data);
    window.__NIGHTINGALE_APP_CONFIG__ = bootstrap.config;
    window.__NIGHTINGALE_SONGS_META__ = bootstrap.songsMeta;
    window.__NIGHTINGALE_SERVER_FLAGS__ = {
      dataPathPinned: Boolean(bootstrap.dataPathPinned),
      libraryPinned: Boolean(bootstrap.libraryPinned),
    };
  } catch {}
}

/**
 * A self-hosted server that requires a login answers `/api/bootstrap` with 401
 * until the browser has a session, so the sign-in screen replaces the app.
 * Any failure to ask means the server has no login to show.
 */
/**
 * The queue QR carries a pairing code. Exchanging it signs this phone in with
 * a limited session and takes the code out of the address bar.
 */
async function redeemPairingLink(): Promise<void> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('pair');
  if (isTauri || code === null) {
    return;
  }

  try {
    await redeemPairing(code);
  } catch {
    // An expired code falls through to the normal sign-in screen.
  }
  url.searchParams.delete('pair');
  window.history.replaceState(null, '', url);
}

async function loadLoginRequirement(): Promise<{ setupRequired: boolean } | null> {
  if (isTauri) {
    return null;
  }

  try {
    const status = await loadAuthStatus();
    return status.enabled && status.authenticated !== true
      ? { setupRequired: status.setupRequired === true }
      : null;
  } catch {
    return null;
  }
}

async function start(): Promise<void> {
  const root = document.getElementById('root');
  if (root === null) {
    throw new Error('Missing application root');
  }

  await redeemPairingLink();
  const login = await loadLoginRequirement();
  if (login !== null) {
    ReactDOM.createRoot(root).render(
      <React.StrictMode>
        <ThemeProvider defaultTheme="dark">
          <AuthGate
            setupRequired={login.setupRequired}
            onSignedIn={() => window.location.reload()}
          />
        </ThemeProvider>
      </React.StrictMode>,
    );
    return;
  }

  await loadBootstrap();
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
