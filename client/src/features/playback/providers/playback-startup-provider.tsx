import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { themeKey } from '@/features/playback/components/theme';

import {
  PlaybackStartupActionsContext,
  PlaybackStartupStateContext,
  type PlaybackStartupActions,
  type PlaybackStartupState,
} from './playback-startup-context';
import { usePlaybackThemeState } from './playback-theme-context';
import { usePlaybackTranscriptState } from './playback-transcript-context';
import {
  usePlaybackTransportActions,
  usePlaybackTransportState,
} from './playback-transport-context';

type PlaybackStartupProviderProps = {
  /** Seconds counted while the song loads; the song starts once both are done. 0 starts at once. */
  countdownSeconds: number;
  children: ReactNode;
};

export function PlaybackStartupProvider({
  countdownSeconds,
  children,
}: PlaybackStartupProviderProps) {
  const { isReady: audioReady } = usePlaybackTransportState();
  const { startPlayback } = usePlaybackTransportActions();
  const { isReady: transcriptReady } = usePlaybackTranscriptState();
  const { theme } = usePlaybackThemeState();
  const activeThemeKey = themeKey(theme);
  const [readyBackgroundKey, setReadyBackgroundKey] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [remaining, setRemaining] = useState(countdownSeconds);

  const markBackgroundReady = useCallback((key: string) => {
    setReadyBackgroundKey(key);
  }, []);

  useEffect(() => {
    const ready = audioReady && transcriptReady && readyBackgroundKey === activeThemeKey;
    if (!ready || remaining > 0 || started) {
      return undefined;
    }

    let paintFrame = 0;
    const commitFrame = requestAnimationFrame(() => {
      paintFrame = requestAnimationFrame(() => setStarted(true));
    });

    return () => {
      cancelAnimationFrame(commitFrame);
      cancelAnimationFrame(paintFrame);
    };
  }, [activeThemeKey, audioReady, readyBackgroundKey, remaining, started, transcriptReady]);

  useEffect(() => {
    if (remaining <= 0) {
      return undefined;
    }

    const tick = window.setTimeout(() => setRemaining((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(tick);
  }, [remaining]);

  useEffect(() => {
    if (!started || remaining > 0) {
      return undefined;
    }

    const playbackFrame = requestAnimationFrame(startPlayback);
    return () => cancelAnimationFrame(playbackFrame);
  }, [remaining, startPlayback, started]);

  const countdown = remaining > 0 ? remaining : null;
  const stateValue = useMemo<PlaybackStartupState>(
    () => ({ started, countdown }),
    [started, countdown],
  );
  const actionsValue = useMemo<PlaybackStartupActions>(
    () => ({ markBackgroundReady }),
    [markBackgroundReady],
  );

  return (
    <PlaybackStartupStateContext.Provider value={stateValue}>
      <PlaybackStartupActionsContext.Provider value={actionsValue}>
        {children}
      </PlaybackStartupActionsContext.Provider>
    </PlaybackStartupStateContext.Provider>
  );
}
