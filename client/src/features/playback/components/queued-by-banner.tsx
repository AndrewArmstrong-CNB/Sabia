import { useEffect, useState } from 'react';

import { t, useTranslation } from '@/i18n';

const VISIBLE_MS = 8000;

/** Names whoever queued the song for a few seconds after it starts. */
export const QueuedByBanner = ({ profile }: { profile: string }) => {
  useTranslation();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) {
    return null;
  }

  return (
    <output className="pointer-events-none fixed inset-x-0 top-6 z-40 flex justify-center px-4">
      <p className="rounded-full bg-black/60 px-4 py-1.5 text-sm font-medium text-white backdrop-blur">
        {t('playback.queuedBy', { profile })}
      </p>
    </output>
  );
};
