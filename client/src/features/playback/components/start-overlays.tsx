import { LoadingScreen } from '@/features/playback/components/loading-screen';
import { QueuedByBanner } from '@/features/playback/components/queued-by-banner';
import { isScreenMode } from '@/features/screen/screen-mode';
import type { Song } from '@/types/Song';

type StartOverlaysProps = {
  song: Song;
  started: boolean;
  countdown: number | null;
  queuedBy?: string;
};

/** Everything shown around the start of a song: loading with its countdown, then who queued it. */
export const StartOverlays = ({ song, started, countdown, queuedBy }: StartOverlaysProps) => (
  <>
    <LoadingScreen song={song} queuedBy={queuedBy} countdown={countdown} leaving={started} />
    {/* A screen names who queued the song while it loads, so the banner would only cover the title. */}
    {started && queuedBy !== undefined && !isScreenMode() && <QueuedByBanner profile={queuedBy} />}
  </>
);
