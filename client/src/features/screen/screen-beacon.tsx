import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { getActiveTv, sendTvHeartbeat, setActiveTv } from '@/bridge/tv';

import { enterScreenMode, isScreenMode, screenSessionId, screenSessionName } from './screen-mode';
import { ScreenQr } from './screen-qr';

const BEAT_MS = 10_000;

/**
 * Lives for the whole life of a screen window, across the idle page and playback: keeps its
 * TV session registered, makes the window act on it, and always shows the session's QR code.
 */
export const ScreenBeacon = () => {
  const queryClient = useQueryClient();
  const screen = isScreenMode() || window.location.pathname === '/screen';

  useEffect(() => {
    if (!screen) {
      return undefined;
    }
    enterScreenMode();
    const id = screenSessionId();
    const beat = () =>
      sendTvHeartbeat(id, screenSessionName(id))
        .then(() => {
          // After a server restart the session is gone until this beat brings it back.
          if (getActiveTv() !== id) {
            setActiveTv(id);
            void queryClient.invalidateQueries();
          }
          return undefined;
        })
        .catch(() => undefined);
    void beat();
    const timer = window.setInterval(() => void beat(), BEAT_MS);

    return () => window.clearInterval(timer);
  }, [screen, queryClient]);

  return screen ? <ScreenQr /> : null;
};
