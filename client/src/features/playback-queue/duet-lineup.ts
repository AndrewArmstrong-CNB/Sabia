import type { PlaybackPlayer } from '@/bridge/playback-session';
import type { DuetSingers } from '@/bridge/schemas';
import type { MicDevice } from '@/features/microphone/queries/use-mic-devices';
import { defaultPlayerColor } from '@/shared/player-colors';

/**
 * The two singers of a queued duet, each on a microphone of their own and scored on their own
 * part. Without two microphones there is nobody to score separately, so the song plays as a solo.
 */
export function duetLineup(
  singers: DuetSingers | undefined,
  devices: readonly MicDevice[],
): PlaybackPlayer[] {
  if (singers === undefined || devices.length < 2) {
    return [];
  }
  // Scores are kept per profile, so one profile cannot take both parts.
  const second = singers.duet === singers.lead ? undefined : singers.duet;

  return [
    {
      id: 'duet-lead',
      profile: singers.lead ?? null,
      microphoneId: devices[0].deviceId,
      color: defaultPlayerColor(0),
      part: 'lead',
    },
    {
      id: 'duet-second',
      profile: second ?? null,
      microphoneId: devices[1].deviceId,
      color: defaultPlayerColor(1),
      part: 'duet',
    },
  ];
}
