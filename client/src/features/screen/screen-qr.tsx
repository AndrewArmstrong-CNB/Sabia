import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';

import { loadRemoteInfo } from '@/bridge/remote-control';
import { useActiveTv } from '@/features/tv-sessions/use-tv-sessions';
import { t, useTranslation } from '@/i18n';

import { isScreenMode } from './screen-mode';

const REMOTE_INFO_REFRESH_MS = 5 * 60 * 1000;

const qrDataUrl = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

/**
 * How to join this screen's session from a phone; stays over the idle page and over playback,
 * where it shrinks to the code alone so it does not cover the lyrics.
 */
export const ScreenQr = () => {
  useTranslation();
  const tv = useActiveTv();
  const { pathname } = useLocation();
  const idle = pathname === '/screen';
  const { data: remote } = useQuery({
    queryKey: ['remote-control', 'screen', tv],
    queryFn: loadRemoteInfo,
    enabled: tv !== null && (idle || isScreenMode()),
    retry: false,
    refetchInterval: REMOTE_INFO_REFRESH_MS,
  });

  if (remote?.qrSvg === null || remote?.qrSvg === undefined || !(idle || isScreenMode())) {
    return null;
  }

  if (!idle) {
    return (
      <img
        src={qrDataUrl(remote.qrSvg)}
        alt={t('remote.control.title')}
        className="pointer-events-none fixed right-4 bottom-4 z-50 size-24 rounded-md bg-white p-1"
      />
    );
  }

  return (
    <div className="pointer-events-none fixed right-6 bottom-6 z-50 flex flex-col items-center gap-2 rounded-2xl bg-black/60 p-3 text-white">
      <div className="rounded-xl bg-white p-2">
        <img src={qrDataUrl(remote.qrSvg)} alt={t('remote.control.title')} className="size-32" />
      </div>
      <p className="max-w-32 text-center text-sm font-medium">{t('screen.scan')}</p>
    </div>
  );
};
