import { LoadingScreen } from '@/features/playback/components/loading-screen';
import { QueuedByBanner } from '@/features/playback/components/queued-by-banner';
import { StartCountdown } from '@/features/playback/components/start-countdown';
import type { Song } from '@/types/Song';

type StartOverlaysProps = {
  song: Song;
  started: boolean;
  countdown: number | null;
  queuedBy?: string;
};

/** Everything shown around the start of a song: loading, who queued it, the countdown. */
export const StartOverlays = ({ song, started, countdown, queuedBy }: StartOverlaysProps) => (
  <>
    {!started && <LoadingScreen song={song} queuedBy={queuedBy} />}
    {started && queuedBy !== undefined && <QueuedByBanner profile={queuedBy} />}
    {countdown !== null && <StartCountdown seconds={countdown} />}
  </>
);
