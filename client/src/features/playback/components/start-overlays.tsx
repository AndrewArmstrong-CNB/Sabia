import { LoadingScreen } from '@/features/playback/components/loading-screen';
import { QueuedByBanner } from '@/features/playback/components/queued-by-banner';
import { StartCountdown } from '@/features/playback/components/start-countdown';
import { isScreenMode } from '@/features/screen/screen-mode';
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
    {/* A screen names who queued the song in its countdown, so the banner would only cover the title. */}
    {started && queuedBy !== undefined && !isScreenMode() && <QueuedByBanner profile={queuedBy} />}
    {countdown !== null && <StartCountdown seconds={countdown} queuedBy={queuedBy} />}
  </>
);
