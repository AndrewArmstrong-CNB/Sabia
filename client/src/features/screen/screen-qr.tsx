import { useQuery } from '@tanstack/react-query';

import { loadRemoteInfo } from '@/bridge/remote-control';
import { useActiveTv } from '@/features/tv-sessions/use-tv-sessions';
import { t, useTranslation } from '@/i18n';

const REMOTE_INFO_REFRESH_MS = 5 * 60 * 1000;

const qrDataUrl = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

/** How to join this screen's session from a phone; stays over the idle page and over playback. */
export const ScreenQr = () => {
  useTranslation();
  const tv = useActiveTv();
  const { data: remote } = useQuery({
    queryKey: ['remote-control', 'screen', tv],
    queryFn: loadRemoteInfo,
    enabled: tv !== null,
    retry: false,
    refetchInterval: REMOTE_INFO_REFRESH_MS,
  });

  if (remote?.qrSvg === null || remote?.qrSvg === undefined) {
    return null;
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
