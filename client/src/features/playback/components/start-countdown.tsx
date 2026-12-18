import { t, useTranslation } from '@/i18n';

/** Counts the seconds left before a queued song starts playing. */
export const StartCountdown = ({ seconds, queuedBy }: { seconds: number; queuedBy?: string }) => {
  useTranslation();

  return (
    <output className="pointer-events-none fixed inset-0 z-40 flex flex-col items-center justify-center gap-2 bg-black/40 text-white">
      {queuedBy !== undefined && (
        <span className="text-2xl font-semibold">
          {t('playback.queuedBy', { profile: queuedBy })}
        </span>
      )}
      <span className="text-lg font-medium text-white/80">{t('playback.countdown.getReady')}</span>
      <span className="text-9xl font-bold tabular-nums">{seconds}</span>
    </output>
  );
};
