/**
 * Composite playback provider tree. Order matters: theme/transcript/mic all
 * read from transport, and mic reads the transcript (a duet scores each singer on their own lines).
 */

import type { ReactNode } from 'react';

import type { PlaybackPlayer } from '@/bridge/playback-session';
import type { AppConfig } from '@/types/AppConfig';
import type { Song } from '@/types/Song';

import { PlaybackMicProvider } from './playback-mic-context';
import { PlaybackStartupProvider } from './playback-startup-provider';
import { PlaybackThemeProvider } from './playback-theme-context';
import { PlaybackTranscriptProvider } from './playback-transcript-context';
import { PlaybackTransportProvider } from './playback-transport-context';

type PlaybackProvidersProps = {
  song: Song;
  config: AppConfig | null;
  players?: readonly PlaybackPlayer[];
  startCountdownSeconds?: number;
  children: ReactNode;
};

export function PlaybackProviders({
  song,
  config,
  players,
  startCountdownSeconds = 0,
  children,
}: PlaybackProvidersProps) {
  return (
    <PlaybackTransportProvider
      fileHash={song.file_hash}
      initialGuideVolume={config?.guide_volume ?? 0.3}
      initialMasterVolume={config?.master_volume ?? 1}
    >
      <PlaybackThemeProvider song={song} config={config}>
        <PlaybackTranscriptProvider fileHash={song.file_hash}>
          <PlaybackMicProvider config={config} players={players}>
            <PlaybackStartupProvider countdownSeconds={startCountdownSeconds}>
              {children}
            </PlaybackStartupProvider>
          </PlaybackMicProvider>
        </PlaybackTranscriptProvider>
      </PlaybackThemeProvider>
    </PlaybackTransportProvider>
  );
}

export {
  PlaybackTransportProvider,
  usePlaybackTransportActions,
  usePlaybackTransportState,
  type PlaybackTransportActions,
  type PlaybackTransportState,
} from './playback-transport-context';

export { PlaybackStartupProvider } from './playback-startup-provider';

export {
  PlaybackThemeProvider,
  usePlaybackThemeActions,
  usePlaybackThemeState,
  type PlaybackThemeActions,
  type PlaybackThemeState,
} from './playback-theme-context';

export {
  PlaybackMicProvider,
  usePlaybackMicActions,
  usePlaybackMicState,
  type PlaybackMicActions,
  type PlaybackMicState,
  type PlaybackPlayerMicState,
} from './playback-mic-context';

export {
  PlaybackTranscriptProvider,
  usePlaybackTranscriptActions,
  usePlaybackTranscriptState,
  type PlaybackTranscriptActions,
  type PlaybackTranscriptState,
} from './playback-transcript-context';
